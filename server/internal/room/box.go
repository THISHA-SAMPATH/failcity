package room

import (
	"context"
	"slices"
	"sync"

	"google.golang.org/protobuf/proto"

	pb "failcity/server/internal/failcityv1"
)

const (
	// A browser with this much unread is not keeping up. It is cut off and
	// gets a full picture when it returns.
	mostWaiting = 64
	// A full picture repeats this much, in case the originals were lost.
	keptAnswers = 32
	// With this many updates on their way, about 3 s of them, views are held
	// back. The network would only store them, and they would arrive old.
	mostUnread = 30
	keptCalls  = 10
)

// box holds what one player has yet to be sent. The match puts things in and
// never waits. The connection takes them out at its own pace. Only the newest
// view is kept, but every answer and call is.
type box struct {
	wake chan struct{}

	mu         sync.Mutex
	connection int                // rises each time the player connects
	cut        context.CancelFunc // ends the connection, nil while away
	welcome    *pb.Welcome
	greet      bool
	full       bool
	number     uint64
	read       uint64 // the last number that the browser says it has
	lastID     uint64
	room       *pb.Room
	view       *pb.View
	sentRoom   *pb.Room
	sentView   *pb.View
	answers    []*pb.Answer
	calls      []*pb.HeardCall
	oldAnswers []*pb.Answer
	oldCalls   []*pb.HeardCall
	goodbye    string
}

func newBox(w *pb.Welcome) *box { return &box{wake: make(chan struct{}, 1), welcome: w} }

// change runs f and then tells the connection to look.
func (b *box) change(f func()) {
	b.mu.Lock()
	f()
	b.mu.Unlock()
	select {
	case b.wake <- struct{}{}:
	default: // it has been told already
	}
}

// attach gives the box to a new connection and ends the one before it.
func (b *box) attach(cut context.CancelFunc) int {
	var mine int
	b.change(func() {
		if b.cut != nil {
			b.cut()
		}
		b.connection++
		b.cut, mine = cut, b.connection
		b.greet, b.full, b.read = true, true, b.number
	})
	return mine
}

// detach reports whether the connection was still the player's current one.
func (b *box) detach(connection int) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.connection != connection {
		return false
	}
	b.cut, b.answers, b.calls = nil, nil, nil
	return true
}

func (b *box) current(connection int) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.connection == connection
}

// heard returns the latest calls.
func (b *box) heard() []*pb.HeardCall {
	b.mu.Lock()
	defer b.mu.Unlock()
	return slices.Clone(b.oldCalls)
}

// hangUp ends the connection without a goodbye, so the browser comes back.
func (b *box) hangUp() {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.cut != nil {
		b.cut()
	}
}

// knows sets the token, which a room from the log no longer has.
func (b *box) knows(token string) { b.change(func() { b.welcome.Token = token }) }

func (b *box) greetAgain()         { b.change(func() { b.greet = true }) }
func (b *box) setRoom(r *pb.Room)  { b.change(func() { b.room = r }) }
func (b *box) setView(v *pb.View)  { b.change(func() { b.view = v }) }
func (b *box) used(id uint64)      { b.change(func() { b.lastID = max(b.lastID, id) }) }
func (b *box) leave(reason string) { b.change(func() { b.goodbye = reason }) }
func (b *box) repeat(a *pb.Answer) { b.change(func() { b.queueAnswer(a) }) }
func (b *box) call(c *pb.HeardCall) {
	b.change(func() { b.oldCalls = last(append(b.oldCalls, c), keptCalls); b.queueCall(c) })
}
func (b *box) answer(a *pb.Answer) {
	b.change(func() { b.oldAnswers = last(append(b.oldAnswers, a), keptAnswers); b.queueAnswer(a) })
}

// needPicture comes from a browser that has read up to a gap.
func (b *box) needPicture() { b.change(func() { b.full, b.read = true, b.number }) }

// forget is for the way back to the lobby. The next update is a full one, or a
// slow browser could mix the old match with the new.
func (b *box) forget() {
	b.change(func() { b.view, b.oldCalls, b.calls, b.full = nil, nil, nil, true })
}

func (b *box) hasRead(number uint64) {
	b.change(func() { b.read = max(b.read, min(number, b.number)) })
}

func (b *box) queueAnswer(a *pb.Answer) {
	if b.cut != nil {
		b.answers = append(b.answers, a)
		b.check()
	}
}

func (b *box) queueCall(c *pb.HeardCall) {
	if b.cut != nil {
		b.calls = append(b.calls, c)
		b.check()
	}
}

func (b *box) check() {
	if len(b.answers)+len(b.calls) > mostWaiting {
		b.cut()
	}
}

func last[T any](s []T, n int) []T { return s[max(len(s)-n, 0):] }

// next returns the next message to send, or nil if there is none. An update is
// numbered only when it is taken, so what a slow browser skips leaves no gap.
func (b *box) next() (m *pb.ServerMessage, final bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.greet {
		b.greet = false
		w := proto.CloneOf(b.welcome)
		w.LastId = b.lastID
		return &pb.ServerMessage{Body: &pb.ServerMessage_Welcome{Welcome: w}}, false
	}
	u := &pb.Update{Full: b.full}
	if b.full {
		u.Room, u.View = b.room, b.view
		// Copies, because the lists go on growing while this one is sent.
		u.Answers = append(u.Answers, b.oldAnswers...)
		u.Calls = append(u.Calls, b.oldCalls...)
	} else {
		if b.room != b.sentRoom && !proto.Equal(b.room, b.sentRoom) {
			u.Room = b.room
		}
		news := u.Room != nil || len(b.answers)+len(b.calls) > 0 || b.goodbye != ""
		if b.view != b.sentView && (news || b.number-b.read < mostUnread) {
			u.View = changed(b.sentView, b.view)
		}
		u.Answers, u.Calls = b.answers, b.calls
	}
	if u.Full || u.Room != nil || u.View != nil || len(u.Answers)+len(u.Calls) > 0 {
		b.number++
		u.Number = b.number
		b.full, b.answers, b.calls = false, nil, nil
		b.sentRoom = b.room
		if u.Full || u.View != nil {
			b.sentView = b.view // even if there is none, or a rematch would be compared with the old match
		}
		return &pb.ServerMessage{Body: &pb.ServerMessage_Update{Update: u}}, false
	}
	if b.goodbye != "" {
		return &pb.ServerMessage{Body: &pb.ServerMessage_Goodbye{Goodbye: &pb.Goodbye{Reason: b.goodbye}}}, true
	}
	return nil, false
}

func (b *box) pulse() *pb.ServerMessage {
	b.mu.Lock()
	defer b.mu.Unlock()
	return &pb.ServerMessage{Body: &pb.ServerMessage_Pulse{Pulse: &pb.Pulse{Number: b.number}}}
}
