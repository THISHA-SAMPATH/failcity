package room_test

import (
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"google.golang.org/protobuf/proto"

	pb "failcity/server/internal/failcityv1"
	"failcity/server/internal/room"
	"failcity/server/internal/rules"
)

func stormy(on bool) *pb.ClientMessage {
	return &pb.ClientMessage{Body: &pb.ClientMessage_Settings{Settings: &pb.Settings{BotLevel: "normal", Storm: on}}}
}

// inStorms is a pair of servers that may kill themselves, and a match of two
// minutes.
func inStorms(t *testing.T, f func(w *world)) {
	t.Helper()
	_, levels := load(t)
	cards, err := os.ReadFile("../../../rules/cards.yaml")
	if err != nil {
		t.Fatal(err)
	}
	cfg, err := rules.Load([]byte(strings.Replace(string(cards), "seconds: 600", "seconds: 120", 1)))
	if err != nil {
		t.Fatal(err)
	}
	twoServers(t, cfg, levels, &atomic.Int32{}, f)
}

// match starts one with a Keeper and a Breaker.
func (w *world) match(storm bool, names ...string) (all []*person, code string) {
	w.t.Helper()
	all, code = w.lobby(storm, names...)
	if no := all[0].must(start()); no != "" {
		w.t.Fatal(no)
	}
	return all, code
}

func (w *world) lobby(storm bool, names ...string) (all []*person, code string) {
	w.t.Helper()
	host := w.person(names[0], link{}).create()
	guest := w.person(names[1], link{}).join(host.roomCode())
	all = []*person{host, guest}
	for i, ask := range []*pb.ClientMessage{pick(pb.Role_ROLE_FIXER), pick(pb.Role_ROLE_TIMER), stormy(storm)} {
		if no := all[i%2].must(ask); no != "" {
			w.t.Fatalf("%v: %s", ask, no)
		}
	}
	return all, host.roomCode()
}

func (p *person) report() (r *pb.StormReport) {
	p.get(func() { r = p.room.GetStormReport() })
	return r
}

func (p *person) secondsLeft() (left int) {
	p.get(func() { left = (int(p.view.GetEndTick()) - int(p.view.GetTick())) / 10 })
	return left
}

func (p *person) until(what string, longest time.Duration, f func() bool) {
	p.w.t.Helper()
	for end := time.Now().Add(longest); !f(); time.Sleep(20 * time.Millisecond) {
		if time.Now().After(end) {
			p.w.t.Fatalf("%s waited in vain: %s", p.name, what)
		}
	}
}

func (p *person) untilOver() {
	p.w.t.Helper()
	p.until("the end of the match", 4*time.Minute, func() bool { return p.phase() == pb.Phase_PHASE_OVER })
}

// struck waits for the Storm and takes the dead server off the network.
func (w *world) struck(p *person, code string) *site {
	w.t.Helper()
	before := w.storms.Load()
	s := w.owner(code)
	p.until("the Storm", 3*time.Minute, func() bool { return w.storms.Load() > before })
	s.die()
	return s
}

func TestTheStorm(t *testing.T) {
	t.Parallel()
	inStorms(t, func(w *world) {
		people, code := w.match(true, "Asha", "Ben")
		for round := range 2 { // the second one is a rematch
			if people[0].report() != nil {
				w.t.Error("there is a report before the Storm")
			}
			dead := w.struck(people[0], code)
			left := people[0].secondsLeft()
			if left > 90 || left < 20 {
				w.t.Errorf("it struck %d seconds before the end", left)
			}
			for _, p := range people {
				if r := p.report(); r == nil || r.GetOver() {
					w.t.Errorf("%s was not told that it has struck: %v", p.name, r)
				}
			}
			var tick uint32
			people[1].get(func() { tick = people[1].view.GetTick() })
			began := time.Now()
			people[1].until("the match goes on", 20*time.Second, func() (on bool) {
				people[1].get(func() { on = people[1].view.GetTick() > tick })
				return on
			})
			stood := time.Since(began)
			dead.start()
			time.Sleep(time.Second)
			got := people[1].report()
			if told := time.Duration(got.GetMilliseconds()) * time.Millisecond; !got.GetOver() || (told-stood).Abs() > time.Second {
				w.t.Errorf("the match stood still for %v, but the report says %v", stood, got)
			}
			if !proto.Equal(got, people[0].report()) {
				w.t.Error("the teams were told different things")
			}
			people[0].untilOver()
			time.Sleep(time.Second)
			if n := w.storms.Load(); int(n) != round+1 {
				w.t.Errorf("%d Storms after %d matches", n, round+1)
			}
			if !proto.Equal(got, people[0].report()) {
				w.t.Error("the report is gone after the match")
			}
			nobodyNoticed(w, append([]*person{nil}, people...))
			if round == 0 {
				if no := people[0].must(&pb.ClientMessage{Body: &pb.ClientMessage_Rematch{Rematch: &pb.Rematch{}}}); no != "" {
					w.t.Fatal(no)
				}
				people[0].get(func() {
					if !people[0].room.GetStorm() {
						w.t.Error("the rematch has forgotten what the host chose")
					}
				})
				if no := people[0].must(start()); no != "" {
					w.t.Fatal(no)
				}
				for _, p := range people {
					p.get(func() { p.back = 0 }) // it is another clock
				}
			}
		}
		for _, p := range people {
			p.leave()
		}
	})
}

// A whole match with a bad network, and the usual check of the log.
func TestAStormLosesNothing(t *testing.T) {
	t.Parallel()
	inStorms(t, func(w *world) {
		over, quiet := make(chan struct{}), make(chan struct{})
		w.calm = func() {
			close(over)
			<-quiet
			if w.storms.Load() != 1 {
				w.t.Errorf("%d Storms", w.storms.Load())
			}
			w.hub = w.owner(w.getCode()).hub
		}
		go func() {
			defer close(quiet)
			for w.storms.Load() == 0 {
				select {
				case <-over:
					return
				case <-time.After(20 * time.Millisecond):
				}
			}
			for _, s := range w.sites {
				select {
				case <-s.mortal.died:
					s.die()
				default:
				}
			}
		}()
		finishMatch(w, link{loss: 0.02, delay: 50 * time.Millisecond, repeat: 0.1, cutIn: time.Minute})
	})
}

func TestNoStorm(t *testing.T) {
	t.Parallel()
	for name, c := range map[string]struct {
		wanted bool
		before func(other *site)
	}{
		"the host did not choose it": {false, func(*site) {}},
		"the other server is gone": {true, func(other *site) {
			other.now.Store(nil)
			other.stop()
			other.hub.Wait()
		}},
		"the other server is frozen": {true, func(other *site) { go other.freeze(3 * time.Minute) }},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			inStorms(t, func(w *world) {
				people, code := w.match(c.wanted, "Asha", "Ben")
				for _, s := range w.sites {
					if s != w.owner(code) {
						c.before(s)
					}
				}
				people[0].untilOver()
				if n := w.storms.Load(); n != 0 || people[0].report() != nil {
					w.t.Errorf("%d Storms, and the report says %v", n, people[0].report())
				}
				for _, p := range people {
					p.leave()
				}
				time.Sleep(3 * time.Minute) // until the frozen one is awake
			})
		})
	}
}

// Without a log that lasts, a killed server would end the match.
func TestNoStormOnOneServer(t *testing.T) {
	t.Parallel()
	inWorld(t, nil, func(w *world) {
		w.hub.AllowStorm(func() { w.t.Error("the only server killed itself") })
		host := w.person("Asha", link{}).create()
		if no := host.must(stormy(true)); no != "" {
			w.t.Error(no)
		}
		host.get(func() {
			if host.room.GetCanStorm() || host.room.GetStorm() {
				w.t.Error("a Storm is offered")
			}
		})
		host.leave()
	})
}

func TestAStormWaitsForTheOtherServer(t *testing.T) {
	t.Parallel()
	inStorms(t, func(w *world) {
		people, code := w.match(true, "Asha", "Ben")
		var other *site
		for _, s := range w.sites {
			if s != w.owner(code) {
				other = s
			}
		}
		other.now.Store(nil)
		other.stop()
		other.hub.Wait()
		people[0].until("half a minute before the end", 2*time.Minute, func() bool { return people[0].secondsLeft() <= 30 })
		if w.storms.Load() != 0 {
			w.t.Fatal("it struck without another server")
		}
		other.start()
		w.struck(people[0], code)
		people[0].untilOver()
		if !people[0].report().GetOver() {
			w.t.Error("there is no report")
		}
		for _, p := range people {
			p.leave()
		}
	})
}

// The server that takes over dies as soon as it has the match.
func TestAStormStrikesOnce(t *testing.T) {
	t.Parallel()
	inStorms(t, func(w *world) {
		people, code := w.match(true, "Asha", "Ben")
		for _, s := range w.sites {
			if s != w.owner(code) {
				s.mortal.dieIn(func(room.Entry) bool { return true }, true)
			}
		}
		first := w.struck(people[0], code)
		for _, s := range w.sites {
			if s != first {
				s.die()
				first.start()
				time.Sleep(time.Second)
				s.start()
			}
		}
		people[0].untilOver()
		if n := w.storms.Load(); n != 1 || !people[0].report().GetOver() {
			w.t.Errorf("%d Storms, and the report says %v", n, people[0].report())
		}
		nobodyNoticed(w, append([]*person{nil}, people...))
		for _, p := range people {
			p.leave()
		}
	})
}

// Each of two servers has a match with a Storm at the same moment, and each
// would count on the other.
func TestTwoStorms(t *testing.T) {
	t.Parallel()
	inStorms(t, func(w *world) {
		w.sites[0].now.Store(nil)
		one, codeOne := w.lobby(true, "Asha", "Ben")
		w.sites[0].now.Store(w.sites[0].hub)
		w.sites[1].now.Store(nil)
		two, codeTwo := w.lobby(true, "Cleo", "Dev")
		w.sites[1].now.Store(w.sites[1].hub)
		_, _ = one[0].ask(start()), two[0].ask(start())
		time.Sleep(time.Second)
		if w.owner(codeOne) == w.owner(codeTwo) {
			w.t.Fatal("both matches are on one server")
		}
		over := make(chan struct{})
		watched := make(chan struct{})
		go func() {
			defer close(watched)
			dead := func(s *site) bool {
				select {
				case <-s.mortal.died:
					return true
				default:
					return false
				}
			}
			for {
				for i, s := range w.sites {
					if !dead(s) {
						continue
					}
					s.die()
					for range 100 { // two seconds, as in play.sh
						if dead(w.sites[1-i]) {
							w.t.Error("both servers are dead")
							w.sites[1-i].die()
							w.sites[1-i].start()
						}
						time.Sleep(20 * time.Millisecond)
					}
					s.start()
				}
				select {
				case <-over:
					return
				case <-time.After(20 * time.Millisecond):
				}
			}
		}()
		all := append(one, two...)
		for _, p := range all {
			p.untilOver()
			if !p.report().GetOver() {
				w.t.Errorf("%s has no report", p.name)
			}
		}
		close(over)
		<-watched
		if n := w.storms.Load(); n != 2 {
			w.t.Errorf("%d Storms for two matches", n)
		}
		nobodyNoticed(w, append([]*person{nil}, all...))
		for _, p := range all {
			p.leave()
		}
	})
}

// NATS goes away just before the Storm. A server that cannot write down that
// it strikes must not strike.
func TestNoStormWithoutTheLog(t *testing.T) {
	t.Parallel()
	inStorms(t, func(w *world) {
		people, code := w.match(true, "Asha", "Ben")
		people[0].until("the time before the Storm", time.Minute, func() bool { return people[0].secondsLeft() <= 82 })
		w.offline.Store(true)
		time.Sleep(50 * time.Second)
		if n := w.storms.Load(); n != 0 {
			w.t.Fatalf("%d Storms without the log", n)
		}
		w.offline.Store(false)
		w.struck(people[0], code)
		people[0].untilOver()
		if n := w.storms.Load(); n != 1 || !people[0].report().GetOver() {
			w.t.Errorf("%d Storms, and the report says %v", n, people[0].report())
		}
		nobodyNoticed(w, append([]*person{nil}, people...))
		for _, p := range people {
			p.leave()
		}
	})
}

// The log is lost between the claim and the mark.
func TestNoStormWithoutTheMark(t *testing.T) {
	t.Parallel()
	inStorms(t, func(w *world) {
		w.beats.claimed = func() { w.offline.Store(true) }
		people, _ := w.match(true, "Asha", "Ben")
		people[0].until("the claim", 3*time.Minute, w.offline.Load)
		time.Sleep(10 * time.Second)
		if n := w.storms.Load(); n != 0 {
			w.t.Errorf("%d servers killed themselves without a mark in the log", n)
		}
		w.offline.Store(false)
		people[0].untilOver()
		for _, p := range people {
			p.leave()
		}
	})
}
