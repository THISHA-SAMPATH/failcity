package room_test

import (
	"context"
	"math/rand/v2"
	"net/http"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"failcity/server/internal/bots"
	pb "failcity/server/internal/failcityv1"
	"failcity/server/internal/gateway"
	"failcity/server/internal/room"
	"failcity/server/internal/rules"
)

// beats is the table with the signs of life.
type beats struct {
	mu   sync.Mutex
	last map[string]uint64
	n    uint64
	turn time.Time // until then nobody else may kill itself
	// Called once, after the first claim.
	claimed func()
}

func newBeats() *beats { return &beats{last: map[string]uint64{}} }

func (b *beats) beat(server string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.n++
	b.last[server] = b.n
}

func (b *beats) claim() bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	if time.Now().Before(b.turn) {
		return false
	}
	b.turn = time.Now().Add(10 * time.Second)
	if b.claimed != nil {
		b.claimed()
		b.claimed = nil
	}
	return true
}

func (b *beats) all() map[string]uint64 {
	b.mu.Lock()
	defer b.mu.Unlock()
	out := map[string]uint64{}
	for k, v := range b.last {
		out[k] = v
	}
	return out
}

func (b *beats) leave(server string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	delete(b.last, server)
}

// site is one of two match servers, with a network address of its own.
type site struct {
	name   string
	w      *world
	pipes  *pipes
	now    atomic.Pointer[room.Hub]
	hub    *room.Hub
	stop   context.CancelFunc
	mortal *mortal
}

func (s *site) start() {
	s.w.t.Helper()
	ctx, stop := context.WithCancel(s.w.t.Context())
	s.mortal = newMortal(s.w.log, s.w.end)
	s.mortal.beats, s.mortal.away = s.w.beats, &s.w.offline
	hub := room.NewHub(ctx, s.w.cfg, s.w.levels, s.mortal, s.w.saved, s.w.limits)
	hub.SetSeed(7)
	if s.w.storms != nil {
		own := s.mortal
		hub.AllowStorm(func() { own.kill(s.w.storms) })
	}
	if err := hub.Share(s.mortal); err != nil {
		s.w.t.Error(err)
	}
	s.hub, s.stop = hub, stop
	s.now.Store(hub)
}

// die waits for the write at which the server dies, and takes it off the
// network.
func (s *site) die() {
	<-s.mortal.died
	s.now.Store(nil)
	s.pipes.cut()
	old, stop := s.hub, s.stop
	s.w.bury = append(s.w.bury, func() { stop(); old.Wait() })
}

// freeze stops the server like a paused program: its connections stay open.
func (s *site) freeze(d time.Duration) {
	thaw := make(chan struct{})
	s.mortal.ice.Store(&thaw)
	s.pipes.ice.Store(&thaw)
	time.Sleep(d)
	s.mortal.ice.Store(nil)
	s.pipes.ice.Store(nil)
	close(thaw)
}

func (w *world) setCode(code string) { w.code.Store(code) }

func (w *world) getCode() string {
	code, _ := w.code.Load().(string)
	return code
}

func (w *world) owner(code string) *site {
	for range 200 {
		for _, s := range w.sites {
			if h := s.now.Load(); h != nil && h.Has(code) {
				return s
			}
		}
		time.Sleep(50 * time.Millisecond)
	}
	w.t.Fatal("nobody has the room")
	return nil
}

func inTwoServers(t *testing.T, f func(w *world)) {
	t.Helper()
	cfg, levels := load(t)
	twoServers(t, cfg, levels, nil, f)
}

func twoServers(t *testing.T, cfg rules.Config, levels []bots.Level, storms *atomic.Int32, f func(w *world)) {
	t.Helper()
	synctest.Test(t, func(t *testing.T) {
		w := &world{
			t: t, log: room.NewMemoryLog(), saved: &results{}, front: newPipes(), cfg: cfg, levels: levels,
			limits: room.DefaultLimits(), end: make(chan struct{}), beats: newBeats(), storms: storms,
		}
		var ends []func() error
		hosts := map[string]*pipes{}
		for _, name := range []string{"one", "two"} {
			s := &site{name: name, w: w, pipes: newPipes()}
			hosts[name+":80"] = s.pipes
			w.sites = append(w.sites, s)
			s.start()
			inner := &http.Server{ReadHeaderTimeout: time.Minute, Handler: http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
				if h := s.now.Load(); h != nil {
					h.ServeHTTP(rw, r)
					return
				}
				panic(http.ErrAbortHandler)
			})}
			go func() { _ = inner.Serve(s.pipes) }()
			ends = append(ends, inner.Close)
		}
		outer := &http.Server{
			Handler:           gateway.New([]string{"ws://one/play", "ws://two/play"}, clientOf("gateway:1", hosts), nil, gateway.DefaultLimits()),
			ReadHeaderTimeout: time.Second,
		}
		go func() { _ = outer.Serve(w.front) }()
		f(w)
		endWorld(w)
		_ = outer.Close()
		for _, end := range ends {
			_ = end()
		}
	})
}

func endWorld(w *world) {
	close(w.end)
	for _, s := range w.sites {
		if s.now.Load() != nil {
			s.stop()
			s.hub.Wait()
		}
	}
	for _, bury := range w.bury {
		bury()
	}
}

// nobodyNoticed checks what a takeover must never do to the players.
func nobodyNoticed(w *world, people []*person) {
	w.t.Helper()
	for _, p := range people[1:] {
		p.get(func() {
			if p.goodbye != "" {
				w.t.Errorf("%s was sent away: %s", p.name, p.goodbye)
			}
			if p.back > w.cfg.Guide().TicksPerSecond {
				w.t.Errorf("for %s the clock went back by %d ticks", p.name, p.back)
			}
		})
	}
}

// The server that runs the match dies again and again, in the middle of a
// write. The other one goes on, and a new one takes the free place.
func TestAHundredKills(t *testing.T) {
	t.Parallel()
	kills := 0
	for seed := uint64(1); kills < 100; seed++ {
		if seed > 12 {
			t.Fatalf("only %d kills", kills)
		}
		inTwoServers(t, func(w *world) {
			dice := rand.New(rand.NewPCG(seed, 11))
			over, quiet := make(chan struct{}), make(chan struct{})
			w.calm = func() {
				close(over)
				<-quiet
				time.Sleep(6 * time.Second)
				w.hub = w.owner(w.getCode()).hub
			}
			go func() {
				defer close(quiet)
				for w.getCode() == "" {
					time.Sleep(time.Second)
				}
				for {
					select {
					case <-over:
						return
					case <-time.After(time.Duration(500+dice.IntN(6000)) * time.Millisecond):
					}
					s := w.owner(w.getCode())
					writes, kept := 1+dice.IntN(12), dice.IntN(2) == 0
					s.mortal.dieIn(func(room.Entry) bool { writes--; return writes <= 0 }, kept)
					select {
					case <-s.mortal.died:
					case <-over:
						if !s.mortal.spare() {
							return
						}
					}
					s.die()
					kills++
					time.Sleep(time.Duration(dice.IntN(1500)) * time.Millisecond)
					s.start()
				}
			}()
			finishMatch(w, link{loss: 0.02, delay: 50 * time.Millisecond, repeat: 0.1, cutIn: 5 * time.Minute})
		})
	}
	t.Logf("%d kills", kills)
}

// The owner is paused for 20 seconds and wakes up believing that it still has
// the match.
func TestAFrozenServer(t *testing.T) {
	t.Parallel()
	inTwoServers(t, func(w *world) {
		people := w.sixPeople(link{})
		code := people[1].roomCode()
		time.Sleep(4300 * time.Millisecond)
		old := w.owner(code)
		var before uint32
		people[4].get(func() { before = people[4].view.GetTick() })
		go old.freeze(20 * time.Second)
		time.Sleep(8 * time.Second)
		if no := people[3].must(act(pb.ActKind_ACT_KIND_USE_TOOL, "look-closer", "water", "")); no != "" {
			w.t.Errorf("the new owner refused: %q", no)
		}
		people[4].get(func() {
			if people[4].view.GetTick() < before+10 {
				w.t.Error("the match does not go on")
			}
		})
		time.Sleep(20 * time.Second)
		if old.hub.Has(code) {
			w.t.Error("the old server still thinks that it has the match")
		}
		if w.owner(code) == old {
			w.t.Error("the match has not moved")
		}
		nobodyNoticed(w, people)
		for _, p := range people[1:] {
			p.leave()
		}
	})
}

// In the lobby nothing is written for minutes, so no refused write would tell
// the old owner that it has lost the room.
func TestAFrozenServerWithALobby(t *testing.T) {
	t.Parallel()
	inTwoServers(t, func(w *world) {
		host := w.person("Asha", link{}).create()
		code := host.roomCode()
		old := w.owner(code)
		old.freeze(20 * time.Second)
		time.Sleep(time.Second)
		if old.hub.Has(code) {
			w.t.Error("the old server still thinks that it has the room")
		}
		guest := w.person("Ben", link{}).join(code)
		if no := guest.must(pick(pb.Role_ROLE_TIMER)); no != "" {
			w.t.Errorf("the guest cannot sit down: %s", no)
		}
		host.get(func() {
			if host.goodbye != "" || len(host.room.GetSeats()) != 6 || host.room.GetSeats()[5].GetNickname() != "Ben" {
				w.t.Errorf("the host does not see the guest: %q, %v", host.goodbye, host.room)
			}
		})
		host.leave()
		guest.leave()
	})
}

// The limit on wrong codes has to protect the rooms of both servers, and to be
// no stricter than with one.
func TestGuessingCodesOnTwoServers(t *testing.T) {
	t.Parallel()
	inTwoServers(t, func(w *world) {
		host := w.person("Asha", link{})
		host.from = "10.0.0.2:1" // not the one who guesses
		host.create()
		code := host.roomCode()
		first := w.owner(code)
		first.mortal.dieIn(func(room.Entry) bool { return true }, false)
		_ = host.ask(pick(pb.Role_ROLE_TIMER)) // so that there is something to write
		first.die()
		time.Sleep(5 * time.Second)
		first.start()
		if w.owner(code) != w.sites[1] {
			w.t.Fatal("the room is not on the second server")
		}
		try := func(code string) string {
			p := w.person("Dev", link{}).join(code)
			time.Sleep(500 * time.Millisecond)
			defer p.leave()
			said := ""
			p.get(func() { said = p.goodbye })
			return said
		}
		for i := range w.limits.WrongCodes {
			if no := try("YYYYYY"); no != room.NoSuchRoom {
				w.t.Fatalf("wrong code %d: %q", i+1, no)
			}
		}
		if no := try("YYYYYY"); no != room.TooManyTries {
			w.t.Errorf("one more wrong code: %q", no)
		}
		if no := try(code); no != room.TooManyTries {
			w.t.Errorf("the right code after too many wrong ones: %q", no)
		}
		host.leave()
	})
}

// Both servers lose NATS at once. Neither may take the other for dead.
func TestNATSIsAway(t *testing.T) {
	t.Parallel()
	for name, d := range map[string]time.Duration{"briefly": 3 * time.Second, "for longer than a write waits": 12 * time.Second} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			inTwoServers(t, func(w *world) {
				people := w.sixPeople(link{})
				code := people[1].roomCode()
				time.Sleep(4300 * time.Millisecond)
				old := w.owner(code)
				var before uint32
				people[1].get(func() { before = people[1].view.GetTick() })
				w.offline.Store(true)
				time.Sleep(d)
				w.offline.Store(false)
				time.Sleep(15 * time.Second)
				if d < 5*time.Second && w.owner(code) != old {
					w.t.Error("the match changed hands for nothing")
				}
				people[1].get(func() {
					if people[1].view.GetTick() < before+40 {
						w.t.Errorf("the match went from tick %d to %d only", before, people[1].view.GetTick())
					}
				})
				nobodyNoticed(w, people)
				for _, p := range people[1:] {
					p.leave()
				}
			})
		})
	}
}

// A server that is stopped properly hands over at once.
func TestAProperStopHandsOver(t *testing.T) {
	t.Parallel()
	inTwoServers(t, func(w *world) {
		people := w.sixPeople(link{})
		code := people[1].roomCode()
		time.Sleep(4300 * time.Millisecond)
		s := w.owner(code)
		s.now.Store(nil)
		s.stop()
		s.hub.Wait()
		time.Sleep(time.Second)
		for _, other := range w.sites {
			if other != s && !other.hub.Has(code) {
				w.t.Error("the other server has not taken over within a second")
			}
		}
		time.Sleep(5 * time.Second)
		nobodyNoticed(w, people)
		for _, p := range people[1:] {
			p.leave()
		}
	})
}

// The clock stands still until everybody who was there is back, but not for
// ever.
func TestTheClockWaits(t *testing.T) {
	t.Parallel()
	inTwoServers(t, func(w *world) {
		people := w.sixPeople(link{})
		code := people[1].roomCode()
		time.Sleep(12 * time.Second)
		people[6].leave() // away, and never back
		time.Sleep(500 * time.Millisecond)
		s := w.owner(code)
		s.mortal.dieIn(func(room.Entry) bool { return true }, true)
		s.die()
		died := time.Now()
		next := w.owner(code)
		first, _, _ := next.hub.Now(code, pb.Role_ROLE_WATCHER)
		var went time.Duration
		for went == 0 && time.Since(died) < 20*time.Second {
			time.Sleep(50 * time.Millisecond)
			if v, _, _ := next.hub.Now(code, pb.Role_ROLE_WATCHER); v.GetTick() > first.GetTick() {
				went = time.Since(died)
			}
		}
		if went < 6500*time.Millisecond || went > 8*time.Second {
			w.t.Errorf("with one missing, the clock went on after %v", went)
		}
		for _, p := range people[1:6] {
			p.get(func() {
				if n := p.view.GetTick(); n < first.GetTick() {
					w.t.Errorf("%s is not back", p.name)
				}
			})
			p.leave()
		}
	})
}

func TestTheClockDoesNotWaitForNothing(t *testing.T) {
	t.Parallel()
	inTwoServers(t, func(w *world) {
		people := w.sixPeople(link{})
		code := people[1].roomCode()
		time.Sleep(4 * time.Second)
		s := w.owner(code)
		s.mortal.dieIn(func(room.Entry) bool { return true }, true)
		s.die()
		died := time.Now()
		next := w.owner(code)
		first, _, _ := next.hub.Now(code, pb.Role_ROLE_WATCHER)
		for time.Since(died) < 20*time.Second {
			time.Sleep(50 * time.Millisecond)
			if v, _, _ := next.hub.Now(code, pb.Role_ROLE_WATCHER); v.GetTick() > first.GetTick() {
				break
			}
		}
		if d := time.Since(died); d > 4500*time.Millisecond {
			w.t.Errorf("all were back, but the clock went on after %v only", d)
		}
		nobodyNoticed(w, people)
		for _, p := range people[1:] {
			p.leave()
		}
	})
}

// A room that is on its way to the other server is not "no such room", but one
// that does not exist still is.
func TestWhoIsRefused(t *testing.T) {
	t.Parallel()
	inTwoServers(t, func(w *world) {
		host := w.person("Asha", link{}).create()
		code := host.roomCode()
		if _, err := w.log.Append("ZZZZZZ", room.Place{}, []byte("nonsense"), true); err != nil {
			w.t.Fatal(err)
		}
		s := w.owner(code)
		s.mortal.dieIn(func(room.Entry) bool { return true }, false)
		_ = host.ask(pick(pb.Role_ROLE_TIMER))
		s.die()
		guest := w.person("Ben", link{}).join(code) // nobody has the room now
		time.Sleep(10 * time.Second)
		for _, bad := range []string{"YYYYYY", "ZZZZZZ", "*", "a b.>"} {
			p := w.person("Dev", link{}).join(bad)
			time.Sleep(4 * time.Second)
			p.get(func() {
				if p.goodbye != room.NoSuchRoom {
					w.t.Errorf("%q: %q, want a refusal", bad, p.goodbye)
				}
			})
			p.leave()
		}
		for _, p := range []*person{host, guest} {
			p.get(func() {
				if p.goodbye != "" || len(p.room.GetSeats()) == 0 || len(p.pending) > 0 {
					w.t.Errorf("%s: goodbye %q, room %v, %d open", p.name, p.goodbye, p.room, len(p.pending))
				}
			})
			p.leave()
		}
	})
}
