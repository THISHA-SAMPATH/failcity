package room_test

import (
	"context"
	"errors"
	"math/rand/v2"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"google.golang.org/protobuf/proto"

	pb "failcity/server/internal/failcityv1"
	"failcity/server/internal/room"
)

// mortal is a log that lasts, as one match server sees it. The server can die
// in the middle of a write. After that nothing of it reaches the log.
type mortal struct {
	*room.MemoryLog
	beats *beats
	away  *atomic.Bool                  // nobody reaches the log
	ice   atomic.Pointer[chan struct{}] // while the server is frozen
	gone  chan struct{}                 // closed when the test ends
	died  chan struct{}                 // closed when the server dies

	mu   sync.Mutex
	last func(room.Entry) bool // finds the write at which it dies
	kept bool                  // whether that write still reaches the log
	dead bool
}

func newMortal(l *room.MemoryLog, end chan struct{}) *mortal {
	return &mortal{MemoryLog: l, beats: newBeats(), away: &atomic.Bool{}, gone: end, died: make(chan struct{})}
}

func (m *mortal) Lasts() bool { return true }

func (m *mortal) dieIn(last func(room.Entry) bool, kept bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.last, m.kept = last, kept
}

// spare calls the death off, and reports whether it was too late.
func (m *mortal) spare() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.last = nil
	return m.dead
}

var errDead = errors.New("dead")

// reach waits while the server is frozen or the log is away.
func (m *mortal) reach(patience time.Duration) error {
	for began := time.Now(); ; time.Sleep(50 * time.Millisecond) {
		if ice := m.ice.Load(); ice != nil {
			<-*ice
		}
		m.mu.Lock()
		dead := m.dead
		m.mu.Unlock()
		switch {
		case dead:
			<-m.gone // a dead server does nothing any more
			return errDead
		case !m.away.Load():
			return nil
		case time.Since(began) >= patience:
			return room.ErrAway
		}
	}
}

func (m *mortal) Append(code string, at room.Place, data []byte, whole bool) (room.Place, error) {
	if err := m.reach(5 * time.Second); err != nil {
		return at, err
	}
	m.mu.Lock()
	if !m.dead && m.last != nil && m.last(room.Decode(data)) {
		if m.kept {
			_, _ = m.MemoryLog.Append(code, at, data, whole)
		}
		m.dead = true
		close(m.died)
	}
	m.mu.Unlock()
	if err := m.reach(0); errors.Is(err, errDead) {
		return room.Place{}, err
	}
	return m.MemoryLog.Append(code, at, data, whole)
}

func (m *mortal) Drop(code string, at room.Place) {
	if m.reach(time.Second) == nil {
		m.MemoryLog.Drop(code, at)
	}
}

func (m *mortal) Read(code string) ([][]byte, room.Place, error) {
	if err := m.reach(time.Second); err != nil {
		return nil, room.Place{}, err
	}
	return m.MemoryLog.Read(code)
}

func (m *mortal) Newest(code string) ([]byte, error) {
	if err := m.reach(time.Second); err != nil {
		return nil, err
	}
	return m.MemoryLog.Newest(code)
}

func (m *mortal) Rooms() ([]string, error) {
	if err := m.reach(time.Second); err != nil {
		return nil, err
	}
	return m.MemoryLog.Rooms()
}

func (m *mortal) Beat(server string) error {
	if err := m.reach(time.Second); err != nil {
		return err
	}
	m.beats.beat(server)
	return nil
}

func (m *mortal) Beats() (map[string]uint64, error) {
	if err := m.reach(time.Second); err != nil {
		return nil, err
	}
	return m.beats.all(), nil
}

func (m *mortal) Leave(server string) {
	if m.reach(time.Second) == nil {
		m.beats.leave(server)
	}
}

func (m *mortal) Claim(string) (bool, error) {
	if err := m.reach(time.Second); err != nil {
		return false, err
	}
	return m.beats.claim(), nil
}

// kill is what the server does to itself in the Storm.
func (m *mortal) kill(count *atomic.Int32) {
	m.mu.Lock()
	m.dead = true
	close(m.died)
	count.Add(1)
	m.mu.Unlock()
	<-m.gone
}

// inLastingWorld is a world whose log survives its match servers.
func inLastingWorld(t *testing.T, f func(w *world)) {
	t.Helper()
	memory := room.NewMemoryLog()
	first := newMortal(memory, nil)
	inWorld(t, first, func(w *world) {
		end := make(chan struct{})
		first.gone, first.died = end, make(chan struct{})
		w.log, w.mortal, w.end = memory, first, end
		f(w)
		close(end)
		for _, bury := range w.bury {
			bury()
		}
	})
}

// next starts another match server on the same log.
func (w *world) next() {
	w.t.Helper()
	ctx, stop := context.WithCancel(w.t.Context())
	w.mortal = newMortal(w.log, w.end)
	hub := room.NewHub(ctx, w.cfg, w.levels, w.mortal, w.saved, w.limits)
	hub.SetSeed(7)
	if err := hub.Share(w.mortal); err != nil {
		w.t.Fatal(err)
	}
	w.hub, w.stop = hub, stop
	w.now.Store(hub)
}

// restart stops the match server properly and starts another one later.
func (w *world) restart(down time.Duration) {
	w.now.Store(nil)
	w.stop()
	w.hub.Wait()
	time.Sleep(down)
	w.next()
}

// crashWhen kills it at the first write that fits.
func (w *world) crashWhen(fits func(room.Entry) bool, kept bool) {
	w.mortal.dieIn(fits, kept)
	w.bringBack(time.Second)
}

func (w *world) bringBack(down time.Duration) {
	w.t.Helper()
	select {
	case <-w.mortal.died:
	case <-time.After(time.Minute):
		w.t.Fatal("the server had nothing to write for a minute")
	}
	w.now.Store(nil)
	w.back.cut()
	old, stop := w.hub, w.stop
	w.bury = append(w.bury, func() { stop(); old.Wait() })
	time.Sleep(down)
	w.next()
}

func TestAMatchSurvivesManyCrashes(t *testing.T) {
	t.Parallel()
	for name, seed := range map[string]uint64{"one": 1, "two": 2, "three": 3} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			inLastingWorld(t, func(w *world) {
				dice := rand.New(rand.NewPCG(seed, 9))
				crashes := 0
				over, quiet := make(chan struct{}), make(chan struct{})
				w.calm = func() { close(over); <-quiet }
				go func() {
					defer close(quiet)
					for range 12 {
						select {
						case <-over:
							return // a match may end early
						case <-time.After(time.Duration(5+dice.IntN(30)) * time.Second):
						}
						writes, kept := 1+dice.IntN(12), dice.IntN(2) == 0
						w.mortal.dieIn(func(room.Entry) bool { writes--; return writes == 0 }, kept)
						select {
						case <-w.mortal.died:
						case <-over:
							if !w.mortal.spare() {
								return
							}
						}
						w.bringBack(time.Duration(dice.IntN(4000)) * time.Millisecond)
						crashes++
					}
				}()
				finishMatch(w, link{loss: 0.02, delay: 100 * time.Millisecond, repeat: 0.1, cutIn: 5 * time.Minute})
				if crashes < 5 {
					w.t.Errorf("only %d crashes", crashes)
				}
			})
		})
	}
}

// A request may be saved without its answer, or lost before it was saved. The
// player asks again either way, and it must count once.
func TestARequestCountsOnceAcrossACrash(t *testing.T) {
	t.Parallel()
	for name, kept := range map[string]bool{"saved but not answered": true, "not saved": false} {
		for what, m := range map[string]*pb.ClientMessage{
			"command": act(pb.ActKind_ACT_KIND_USE_TOOL, "look-closer", "water", ""),
			"call":    say(pb.CallKind_CALL_KIND_LOOK_AT, "water", ""),
		} {
			t.Run(name+", "+what, func(t *testing.T) {
				t.Parallel()
				inLastingWorld(t, func(w *world) {
					people := w.sixPeople(link{})
					time.Sleep(2500 * time.Millisecond)
					asked := make(chan string)
					go func() { asked <- people[3].must(m) }()
					w.crashWhen(func(e room.Entry) bool { return len(e.Commands)+e.Calls > 0 }, kept)
					if no := <-asked; no != "" {
						t.Errorf("refused: %s", no)
					}
					time.Sleep(2 * time.Second)
					found := 0
					for _, e := range w.log.Entries() {
						found += e.Calls
						for i := range e.Commands {
							if e.IDs[i] > 0 {
								found++
							}
						}
					}
					if found != 1 {
						t.Errorf("it is in the log %d times", found)
					}
					if m.GetSay() != nil {
						for _, p := range people[1:3] {
							p.get(func() {
								if len(p.calls) != 1 {
									t.Errorf("%s heard the call %d times", p.name, len(p.calls))
								}
							})
						}
					}
					for _, p := range people[1:] {
						p.leave()
					}
				})
			})
		}
	}
}

// Nothing happens in this match, so only the time itself can be lost.
func TestTheClockGoesBackOneSecondAtMost(t *testing.T) {
	t.Parallel()
	inLastingWorld(t, func(w *world) {
		people := w.sixPeople(link{})
		time.Sleep(4*time.Second + 850*time.Millisecond)
		synctest.Wait() // the player has read all that was sent
		seen := people[1].view.GetTick()
		// The server dies between two writes.
		w.now.Store(nil)
		w.mortal.dieIn(func(room.Entry) bool { return true }, false)
		w.back.cut()
		w.bringBack(time.Second)
		v, _, ok := w.hub.Now(people[1].roomCode(), pb.Role_ROLE_WATCHER)
		if ticks := w.cfg.Guide().TicksPerSecond; !ok || int(v.GetTick())+ticks < int(seen) {
			w.t.Errorf("a player saw tick %d, and the match goes on from %d", seen, v.GetTick())
		}
		for _, p := range people[1:] {
			p.leave()
		}
	})
}

func TestALobbySurvives(t *testing.T) {
	t.Parallel()
	inLastingWorld(t, func(w *world) {
		t := w.t
		host := w.person("Asha", link{}).create()
		guest := w.person("Ben", link{}).join(host.roomCode())
		for _, step := range []struct {
			who *person
			ask *pb.ClientMessage
		}{
			{host, pick(pb.Role_ROLE_TIMER)}, {guest, pick(pb.Role_ROLE_FIXER)},
			{host, &pb.ClientMessage{Body: &pb.ClientMessage_Settings{Settings: &pb.Settings{Beginner: true, BotLevel: "easy"}}}},
		} {
			if no := step.who.must(step.ask); no != "" {
				t.Fatal(no)
			}
		}
		var before *pb.Room
		host.get(func() { before = host.room })
		w.restart(3 * time.Second)
		time.Sleep(6 * time.Second)
		host.get(func() {
			if !proto.Equal(host.room, before) {
				t.Errorf("the room was\n%v and is\n%v", before, host.room)
			}
		})
		third := w.person("Chitra", link{}).join(host.roomCode())
		if no := third.must(pick(pb.Role_ROLE_FIXER)); no != room.SeatTaken {
			t.Errorf("a taken seat: %q", no)
		}
		if no := guest.must(start()); no != room.NotHost {
			t.Errorf("the guest is not the host: %q", no)
		}
		if no := host.must(start()); no != "" {
			t.Errorf("the host cannot start: %q", no)
		}
		for _, p := range []*person{host, guest, third} {
			p.leave()
		}
	})
}

// Stopping the server on purpose loses nothing at all, not even a moment.
func TestAPlannedRestart(t *testing.T) {
	t.Parallel()
	inLastingWorld(t, func(w *world) {
		t := w.t
		people := w.sixPeople(link{})
		time.Sleep(7*time.Second + 340*time.Millisecond)
		_, before, _ := w.hub.Now(people[1].roomCode(), pb.Role_ROLE_WATCHER)
		tick := uint32(0)
		people[1].get(func() { tick = people[1].view.GetTick() })
		w.restart(0)
		now, after, ok := w.hub.Now(people[1].roomCode(), pb.Role_ROLE_WATCHER)
		if !ok || before != after || now.GetTick() < tick {
			t.Errorf("the match changed: tick %d became %d, the same: %v", tick, now.GetTick(), before == after)
		}
		time.Sleep(5 * time.Second)
		for _, p := range people[1:] {
			p.get(func() {
				if p.goodbye != "" || p.view.GetTick() < tick+20 {
					t.Errorf("%s was told %q and sees tick %d", p.name, p.goodbye, p.view.GetTick())
				}
			})
			p.leave()
		}
	})
}

// After the end, a restart keeps the result and the open questions.
func TestAFinishedMatchSurvives(t *testing.T) {
	t.Parallel()
	inLastingWorld(t, func(w *world) {
		t := w.t
		p := w.person("Asha", link{}).create()
		if no := p.must(start()); no != "" {
			t.Fatal(no)
		}
		for i := 0; p.phase() != pb.Phase_PHASE_OVER; i++ {
			if i > 700 {
				t.Fatal("the match did not end")
			}
			time.Sleep(time.Second)
		}
		judge := &pb.ClientMessage{Body: &pb.ClientMessage_Feedback{Feedback: &pb.Feedback{Fun: 4, PlayAgain: true}}}
		w.restart(time.Second)
		if no := p.must(judge); no != "" {
			t.Errorf("the answer was refused: %s", no)
		}
		w.restart(time.Second)
		if no := p.must(proto.CloneOf(judge)); no != room.AnsweredBefore {
			t.Errorf("a second answer got %q", no)
		}
		if n := len(w.saved.all()); n != 2 {
			t.Errorf("%d results were noted, want the match and one answer", n)
		}
		if no := p.must(&pb.ClientMessage{Body: &pb.ClientMessage_Rematch{Rematch: &pb.Rematch{}}}); no != "" {
			t.Errorf("no rematch: %s", no)
		}
		w.restart(time.Second)
		if no := p.must(start()); no != "" {
			t.Errorf("the next match cannot start: %s", no)
		}
		p.leave()
	})
}

func TestARoomThatCannotBeReadHurtsNoOther(t *testing.T) {
	t.Parallel()
	inLastingWorld(t, func(w *world) {
		p := w.person("Asha", link{}).create()
		code := p.roomCode()
		if _, err := w.log.Append("ZZZZZZ", room.Place{}, []byte("nonsense"), true); err != nil {
			w.t.Fatal(err)
		}
		w.restart(time.Second)
		if no := p.must(pick(pb.Role_ROLE_TIMER)); no != "" {
			w.t.Errorf("%s did not come back: %s", code, no)
		}
		p.leave()
	})
}

// Rooms that nobody returns to must not stay for ever.
func TestAForgottenRoomIsDropped(t *testing.T) {
	t.Parallel()
	inLastingWorld(t, func(w *world) {
		people := w.sixPeople(link{})
		for _, p := range people[1:] {
			p.leave()
		}
		w.restart(time.Hour)
		time.Sleep(w.limits.Away + time.Second)
		if rooms, err := w.log.Rooms(); err != nil || len(rooms) > 0 {
			w.t.Errorf("%v are still there (%v)", rooms, err)
		}
	})
}
