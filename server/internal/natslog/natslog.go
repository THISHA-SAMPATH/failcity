// Package natslog keeps the rooms' logs in NATS JetStream, so that they
// outlive the match server and another one can go on with them.
package natslog

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"strings"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"

	"failcity/server/internal/room"
)

const (
	streamName = "ROOMS"
	prefix     = "rooms."
	// wholeHeader holds the place of the newest snapshot before a record. A
	// snapshot itself has none.
	wholeHeader = "Failcity-Snapshot"

	largestRecord = 512 << 10
	largestLog    = 1 << 30
	// No room is open for this long. It only clears up what was left behind.
	longestStay = 24 * time.Hour

	// Long enough for a paused server to be missed, not found missing.
	signsStay = 10 * time.Minute
	// By then a killed server is known to be dead, or is back.
	stormTurn = 10 * time.Second

	tryFor  = time.Second     // one attempt to reach the server
	giveUp  = 5 * time.Second // all attempts for one record
	tryWait = 50 * time.Millisecond
)

// Log is a room.Log in NATS. Each room has a subject of its own.
type Log struct {
	conn   *nats.Conn
	js     jetstream.JetStream
	stream jetstream.Stream
	signs  jetstream.KeyValue
	storms jetstream.KeyValue
}

// Open connects and waits for the server until ctx ends.
func Open(ctx context.Context, url string) (*Log, error) {
	for {
		l, err := open(ctx, url)
		if err == nil {
			return l, nil
		}
		select {
		case <-ctx.Done():
			return nil, fmt.Errorf("cannot open the log: %w", err)
		case <-time.After(tryWait):
		}
	}
}

func open(ctx context.Context, url string) (*Log, error) {
	conn, err := nats.Connect(url,
		nats.Name("failcity match server"), nats.MaxReconnects(-1), nats.ReconnectWait(tryWait), nats.Timeout(tryFor),
		// A record must not leave later, after we have given it up.
		nats.ReconnectBufSize(-1),
	)
	if err != nil {
		return nil, err
	}
	js, err := jetstream.New(conn)
	if err != nil {
		conn.Close()
		return nil, err
	}
	stream, err := js.CreateOrUpdateStream(ctx, jetstream.StreamConfig{
		Name: streamName, Subjects: []string{prefix + "*"}, Storage: jetstream.FileStorage,
		MaxAge: longestStay, MaxBytes: largestLog, MaxMsgSize: largestRecord,
		// A full log must say so. Losing old records silently would lose matches.
		Discard: jetstream.DiscardNew,
	})
	if err != nil {
		conn.Close()
		return nil, err
	}
	signs, err := js.CreateOrUpdateKeyValue(ctx, jetstream.KeyValueConfig{
		// On the disk, because in memory the whole table would be gone after NATS restarts.
		Bucket: "SERVERS", History: 1, TTL: signsStay, MaxBytes: 1 << 20, Storage: jetstream.FileStorage,
	})
	if err != nil {
		conn.Close()
		return nil, err
	}
	storms, err := js.CreateOrUpdateKeyValue(ctx, jetstream.KeyValueConfig{
		// A table of its own, because every key in the other one is a server.
		Bucket: "STORMS", History: 1, TTL: stormTurn, MaxBytes: 1 << 20, Storage: jetstream.FileStorage,
	})
	if err != nil {
		conn.Close()
		return nil, err
	}
	return &Log{conn: conn, js: js, stream: stream, signs: signs, storms: storms}, nil
}

// Close ends the connection.
func (l *Log) Close() { l.conn.Close() }

// Lasts is true: the log is still there after this process.
func (l *Log) Lasts() bool { return true }

// Append adds a record. If no answer comes it asks again, and the record still
// counts once.
func (l *Log) Append(code string, at room.Place, data []byte, whole bool) (room.Place, error) {
	ctx, cancel := context.WithTimeout(context.Background(), giveUp)
	defer cancel()
	m := nats.NewMsg(prefix + code)
	m.Data = data
	if !whole {
		m.Header.Set(wholeHeader, strconv.FormatUint(at.Whole, 10))
	}
	id := rand.Text()
	for {
		seq, err := l.try(ctx, m, id, at.Last)
		if err == nil {
			at.Last = seq
			if whole {
				at.Whole = seq
			}
			return at, nil
		}
		var refused *jetstream.APIError
		if errors.Is(err, room.ErrTaken) || (errors.As(err, &refused) && refused.Code < 500) {
			return at, err
		}
		select {
		case <-ctx.Done():
			return at, fmt.Errorf("%w: %w", room.ErrAway, err)
		case <-time.After(tryWait):
		}
	}
}

func (l *Log) try(ctx context.Context, m *nats.Msg, id string, after uint64) (uint64, error) {
	ctx, cancel := context.WithTimeout(ctx, tryFor)
	defer cancel()
	ack, err := l.js.PublishMsg(ctx, m, jetstream.WithMsgID(id), jetstream.WithExpectLastSequencePerSubject(after))
	if err == nil {
		return ack.Sequence, nil
	}
	var refused *jetstream.APIError
	if !errors.As(err, &refused) || (refused.ErrorCode != jetstream.JSErrCodeStreamWrongLastSequence &&
		refused.ErrorCode != jetstream.JSErrCodeStreamWrongLastSequenceConstant) {
		return 0, err
	}
	// Somebody wrote before us. That may have been this very record, whose
	// answer was lost: NATS looks at the place first and at the id second.
	last, err := l.stream.GetLastMsgForSubject(ctx, m.Subject)
	switch {
	case errors.Is(err, jetstream.ErrMsgNotFound):
		return 0, room.ErrTaken
	case err != nil:
		return 0, err
	case last.Header.Get(jetstream.MsgIDHeader) == id:
		return last.Sequence, nil
	}
	return 0, room.ErrTaken
}

// Read returns the newest snapshot and all that came after it.
func (l *Log) Read(code string) ([][]byte, room.Place, error) {
	ctx, cancel := context.WithTimeout(context.Background(), giveUp)
	defer cancel()
	subject := prefix + code
	last, err := l.stream.GetLastMsgForSubject(ctx, subject)
	if err != nil {
		return nil, room.Place{}, err
	}
	at := room.Place{Last: last.Sequence, Whole: last.Sequence}
	if h := last.Header.Get(wholeHeader); h != "" {
		if at.Whole, err = strconv.ParseUint(h, 10, 64); err != nil {
			return nil, room.Place{}, err
		}
	}
	var out [][]byte
	for seq := at.Whole; seq <= at.Last; seq++ {
		m, err := l.stream.GetMsg(ctx, seq, jetstream.WithGetMsgSubject(subject))
		if err != nil {
			return nil, room.Place{}, err
		}
		out = append(out, m.Data)
		seq = m.Sequence // the other rooms' records in between are skipped
	}
	return out, at, nil
}

// Newest returns the newest snapshot.
func (l *Log) Newest(code string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(context.Background(), tryFor)
	defer cancel()
	m, err := l.stream.GetLastMsgForSubject(ctx, prefix+code)
	if err == nil {
		if h := m.Header.Get(wholeHeader); h != "" {
			at, wrong := strconv.ParseUint(h, 10, 64)
			if wrong != nil {
				return nil, wrong
			}
			m, err = l.stream.GetMsg(ctx, at)
		}
	}
	if errors.Is(err, jetstream.ErrMsgNotFound) {
		return nil, room.ErrNoRoom
	}
	if err != nil {
		return nil, err
	}
	return m.Data, nil
}

// Rooms lists the rooms that have a record.
func (l *Log) Rooms() ([]string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), giveUp)
	defer cancel()
	info, err := l.stream.Info(ctx, jetstream.WithSubjectFilter(prefix+"*"))
	if err != nil {
		return nil, err
	}
	out := make([]string, 0, len(info.State.Subjects))
	for s := range info.State.Subjects {
		out = append(out, strings.TrimPrefix(s, prefix))
	}
	return out, nil
}

// Drop forgets a room. If that fails, the room comes back empty once more
// after a restart and is dropped then.
func (l *Log) Drop(code string, at room.Place) {
	ctx, cancel := context.WithTimeout(context.Background(), tryFor)
	defer cancel()
	if err := l.stream.Purge(ctx, jetstream.WithPurgeSubject(prefix+code), jetstream.WithPurgeSequence(at.Last+1)); err != nil {
		slog.Error("cannot clear a room's log", "err", err)
	}
}

// Beat gives a sign of life.
func (l *Log) Beat(server string) error {
	ctx, cancel := context.WithTimeout(context.Background(), tryFor)
	defer cancel()
	_, err := l.signs.Put(ctx, server, nil)
	return err
}

// Beats returns the newest sign of every server.
func (l *Log) Beats() (map[string]uint64, error) {
	ctx, cancel := context.WithTimeout(context.Background(), tryFor)
	defer cancel()
	names, err := l.signs.Keys(ctx)
	if err != nil {
		return nil, err
	}
	out := map[string]uint64{}
	for _, name := range names {
		e, err := l.signs.Get(ctx, name)
		if errors.Is(err, jetstream.ErrKeyNotFound) {
			continue // it has left just now
		}
		if err != nil {
			return nil, err
		}
		out[name] = e.Revision()
	}
	return out, nil
}

// Leave takes the server's sign away.
func (l *Log) Leave(server string) {
	ctx, cancel := context.WithTimeout(context.Background(), tryFor)
	defer cancel()
	if err := l.signs.Purge(ctx, server); err != nil {
		slog.Warn("cannot say goodbye to the other servers", "err", err)
	}
}

// Claim lets one server at a time kill itself.
func (l *Log) Claim(server string) (bool, error) {
	ctx, cancel := context.WithTimeout(context.Background(), tryFor)
	defer cancel()
	_, err := l.storms.Create(ctx, "turn", []byte(server))
	if errors.Is(err, jetstream.ErrKeyExists) {
		return false, nil
	}
	return err == nil, err
}
