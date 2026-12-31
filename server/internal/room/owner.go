package room

import (
	"crypto/rand"
	"errors"
	"log/slog"
	"sync"
	"time"

	"google.golang.org/protobuf/proto"

	logpb "failcity/server/internal/logv1"
	"failcity/server/internal/wire"
)

// Signs is where the match servers show each other that they are alive.
type Signs interface {
	Beat(server string) error
	// Beats returns a number for each server that rises with every beat.
	Beats() (map[string]uint64, error)
	// Leave says that the server has stopped.
	Leave(server string)
	// Claim asks for the right to kill oneself in the Storm. For some seconds
	// only one server gets it, or two could each count on the other.
	Claim(server string) (bool, error)
}

const (
	beatEvery = 500 * time.Millisecond
	// A server that has been silent for this long is taken for dead.
	deadAfter = 2 * time.Second
	// A server trusts itself for less time than the others do.
	trustFor = 1500 * time.Millisecond
	// If our own rounds are further apart, we were asleep or cut off. Then the
	// silence of the others proves nothing.
	longestRound = time.Second
	// Nothing should be left to find by then. It is for what went wrong.
	lookEvery = 5 * time.Second
	// Rooms brought back at the same time.
	atOnce = 8
	// After a takeover the clock waits this long for the players.
	waitForPlayers = 5 * time.Second
)

type sign struct {
	number uint64
	since  time.Time
	alive  bool // it has moved since we watch it
}

// keeper is this server's place among the others.
type keeper struct {
	signs Signs
	name  string // a new one each time the program starts
	look  chan struct{}

	mu     sync.Mutex
	beatAt time.Time
	term   uint64 // rises after each time that the others may have taken us for dead
	round  time.Time
	seen   map[string]sign
	bad    map[string]bool // rooms that cannot be read
}

// Share lets several servers have one log. This one takes the rooms that
// belong to nobody, now and whenever another server dies.
func (h *Hub) Share(signs Signs) error {
	k := &keeper{signs: signs, name: rand.Text(), look: make(chan struct{}, 1), seen: map[string]sign{}, bad: map[string]bool{}}
	h.keeper = k
	if _, err := k.beat(); err != nil {
		return err
	}
	if err := h.takeOver(); err != nil {
		return err
	}
	h.busy.Go(func() {
		t := time.NewTicker(beatEvery)
		defer t.Stop()
		away := false
		for {
			select {
			case <-h.ctx.Done():
				return
			case <-t.C:
			}
			news, err := k.beat()
			if (err != nil) != away {
				away = err != nil
				slog.Warn("the log is out of reach, or back", "err", err)
			}
			if news {
				k.wake()
			}
		}
	})
	h.busy.Go(func() {
		t := time.NewTicker(lookEvery)
		defer t.Stop()
		for {
			select {
			case <-h.ctx.Done():
				return
			case <-t.C:
			case <-k.look:
			}
			if err := h.takeOver(); err != nil {
				slog.Warn("cannot look for rooms", "err", err)
			}
		}
	})
	return nil
}

// wake looks for rooms without an owner soon.
func (k *keeper) wake() {
	select {
	case k.look <- struct{}{}:
	default:
	}
}

// beat gives a sign and reads those of the others. It reports whether one of
// them has died.
func (k *keeper) beat() (news bool, err error) {
	began := time.Now()
	var all map[string]uint64
	if err = k.signs.Beat(k.name); err == nil {
		all, err = k.signs.Beats()
	}
	k.mu.Lock()
	defer k.mu.Unlock()
	if err != nil {
		k.round = time.Time{}
		return false, err
	}
	if began.Sub(k.beatAt) > trustFor {
		k.term++
	}
	k.beatAt = began
	now := time.Now()
	if now.Sub(k.round) > longestRound {
		for name, s := range k.seen {
			s.since = now
			k.seen[name] = s
		}
	}
	for name, s := range k.seen {
		if _, ok := all[name]; !ok {
			delete(k.seen, name)
			news = true
		} else if silent := now.Sub(s.since); all[name] == s.number && silent >= deadAfter && k.round.Sub(s.since) < deadAfter {
			if s.alive {
				slog.Warn("another match server is silent", "other", name, "for", silent)
			}
			news = true
		}
	}
	for name, number := range all {
		if s, ok := k.seen[name]; !ok || s.number != number {
			k.seen[name] = sign{number, now, ok}
		}
	}
	k.round = now
	return news, nil
}

// free reports whether a room of this owner may be taken.
func (k *keeper) free(owner string) bool {
	if owner == k.name {
		return true
	}
	k.mu.Lock()
	s, ok := k.seen[owner]
	silent := k.round.Sub(s.since) >= deadAfter
	k.mu.Unlock()
	if ok {
		return silent
	}
	// It has left, or it started after we last looked. Every server gives its
	// first sign before it has a room, so the table knows.
	all, err := k.signs.Beats()
	_, there := all[owner]
	return err == nil && !there
}

func (k *keeper) spoil(code string) {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.bad[code] = true
}

func (k *keeper) spoilt(code string) bool {
	k.mu.Lock()
	defer k.mu.Unlock()
	return k.bad[code]
}

// trust returns a number that stays the same while nobody can have taken our
// rooms, and 0 while somebody may be doing so.
func (h *Hub) trust() uint64 {
	k := h.keeper
	if k == nil {
		return 1
	}
	k.mu.Lock()
	defer k.mu.Unlock()
	if time.Since(k.beatAt) > trustFor {
		return 0
	}
	return k.term
}

// takeOver brings back every room whose owner is gone, and our own rooms that
// had to stop because the log was out of reach.
func (h *Hub) takeOver() error {
	codes, err := h.log.Rooms()
	if err != nil {
		return err
	}
	places := make(chan struct{}, atOnce)
	var all sync.WaitGroup
	defer all.Wait()
	for _, code := range codes {
		if h.ctx.Err() != nil {
			return nil
		}
		if h.find(code) != nil || h.keeper.spoilt(code) {
			continue
		}
		places <- struct{}{}
		all.Go(func() {
			defer func() { <-places }()
			h.takeRoom(code)
		})
	}
	return nil
}

func (h *Hub) takeRoom(code string) {
	owner, err := h.ownerOf(code)
	if err != nil || !h.keeper.free(owner) {
		return // gone meanwhile, out of reach, or in good hands
	}
	began := time.Now()
	records, at, err := h.log.Read(code)
	if err != nil {
		slog.Warn("cannot read a room", "err", err)
		return
	}
	r, result, err := h.revive(code, records, at)
	if err != nil {
		// It hurts no other room, and its players have to be told that it is gone.
		slog.Error("cannot bring a room back", "err", err)
		h.keeper.spoil(code)
		return
	}
	// This write decides. It comes after the last record that we know, so only
	// one server can succeed, and the old owner cannot write any more.
	r.number++
	s, err := r.snapshot()
	if err == nil {
		err = r.append(&logpb.Record{Body: &logpb.Record_Snapshot{Snapshot: s}}, true)
	}
	if err != nil {
		r.clock.Stop()
		if !errors.Is(err, ErrTaken) {
			slog.Warn("cannot take a room over", "err", err)
		}
		return
	}
	if result != nil {
		r.note(*result)
	}
	r.hold = time.Now().Add(waitForPlayers)
	slog.Info("room taken over", "number", r.number, "phase", r.phase, "ticks", r.tick, "records", len(records), "took", time.Since(began))
	h.mu.Lock()
	h.run(r, "")
	h.mu.Unlock()
}

// ownerOf reads who has a room, from its newest snapshot.
func (h *Hub) ownerOf(code string) (string, error) {
	data, err := h.log.Newest(code)
	if err != nil {
		return "", err
	}
	rec := &logpb.Record{}
	if err := proto.Unmarshal(data, rec); err != nil {
		return "", nil //nolint:nilerr // It belongs to nobody. Reading all of it will tell why.
	}
	return rec.GetSnapshot().GetOwner(), nil
}

// where says what to tell a visitor about a room that is not here.
func (h *Hub) where(code string) string {
	code, ok := wire.CleanCode(code)
	if !ok || h.keeper == nil || h.keeper.spoilt(code) {
		return NoSuchRoom
	}
	if _, err := h.log.Newest(code); errors.Is(err, ErrNoRoom) {
		return NoSuchRoom
	}
	return elsewhere
}
