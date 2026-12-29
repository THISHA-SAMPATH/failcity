package rules

import (
	"slices"
	"testing"
)

// at is the state expected a number of ticks after the attack.
type at struct {
	ticks int
	state State
}

func TestEachAttack(t *testing.T) {
	cases := []struct {
		id, district, need string
		states             []at
		fix                string
	}{
		{"pull-the-plug", "water", "", []at{{0, Slow}, {900, Slow}}, "restart"},
		{"rush-hour", "water", "", []at{{0, Slow}, {299, Slow}, {300, Working}}, "queue-limit"},
		{"slow-road", "hospital", "water", []at{{0, Slow}, {900, Slow}}, "circuit-breaker"},
		{"cut-the-cable", "hospital", "water", []at{{0, Working}, {449, Working}, {450, Down}}, "reroute"},
		{"cut-the-cable", "metro", "exchange", []at{{0, Down}, {300, Down}}, "reroute"},
		{"bad-update", "water", "", []at{{0, Down}, {300, Down}}, "roll-back"},
		{"slow-leak", "water", "", []at{{0, Down}, {99, Down}, {100, Working}, {599, Working}, {600, Down}, {700, Working}}, "roll-back"},
		{"empty-shelves", "water", "", []at{{0, Slow}, {900, Slow}}, "queue-limit"},
		{"expired-badge", "water", "", []at{{0, Down}, {300, Down}}, "renew-badge"},
		{"echo", "water", "", []at{{0, Slow}, {900, Slow}}, "circuit-breaker"},
		{"fog", "water", "", []at{{0, Working}, {199, Working}, {200, Working}}, "look-closer"},
	}
	for _, c := range cases {
		t.Run(c.id+" on "+c.district, func(t *testing.T) {
			m := newMatch(t)
			attack(t, m, c.id, c.district, c.need)
			start := m.s.Tick
			for _, want := range c.states {
				advance(m, start+want.ticks-m.s.Tick)
				wantState(t, m, c.district, want.state)
			}

			m = newMatch(t)
			attack(t, m, c.id, c.district, c.need)
			mustAccept(t, step(m, tool(c.fix, c.district)))
			if len(m.s.Faults) != 0 {
				t.Fatalf("%s did not fix it", c.fix)
			}
			wantState(t, m, c.district, Working)
		})
	}
}

func TestSlowNeighbourDoesNoHarm(t *testing.T) {
	m := newMatch(t)
	attack(t, m, "pull-the-plug", "power", "")
	advance(m, 1000)
	for _, d := range []string{"exchange", "water", "hospital", "metro"} {
		wantState(t, m, d, Working)
	}
}

func TestEchoGoesDownWithAnotherFault(t *testing.T) {
	m := newMatch(t)
	attack(t, m, "echo", "hospital", "")
	attack(t, m, "fog", "hospital", "")
	wantState(t, m, "hospital", Slow)
	attack(t, m, "cut-the-cable", "hospital", "water")
	wantState(t, m, "hospital", Down)
	fillEnergy(m)
	step(m, tool("reroute", "hospital"))
	wantState(t, m, "hospital", Slow)
}

func TestTwoFaultsOnOneDistrict(t *testing.T) {
	m := newMatch(t)
	attack(t, m, "pull-the-plug", "water", "")
	attack(t, m, "expired-badge", "water", "")
	wantState(t, m, "water", Down)
	fillEnergy(m)
	step(m, tool("renew-badge", "water"))
	wantState(t, m, "water", Slow)
	step(m, tool("restart", "water"))
	wantState(t, m, "water", Working)
}

func TestOneToolFixesOnlyTheOldestFault(t *testing.T) {
	m := newMatch(t)
	attack(t, m, "slow-leak", "water", "")
	attack(t, m, "bad-update", "water", "")
	step(m, tool("roll-back", "water"))
	if len(m.s.Faults) != 1 || m.cfg.attacks[m.s.Faults[0].Attack].id != "bad-update" {
		t.Fatalf("faults left: %+v", m.s.Faults)
	}
}

func TestWrongTool(t *testing.T) {
	m := newMatch(t)
	attack(t, m, "expired-badge", "water", "")
	fillEnergy(m)
	step(m, tool("restart", "water"))
	wantResult(t, m, WrongTool)
	if got := m.View(Fixer).Energy; got != 9 {
		t.Fatalf("energy = %d, want 9", got)
	}
	advance(m, 48)
	// The lock covers the whole city, not only the district it was used on.
	wantRefused(t, step(m, tool("restart", "power")), ToolLocked)
	attack(t, m, "pull-the-plug", "power", "")
	step(m, tool("restart", "power"))
	wantResult(t, m, Fixed)
}

func TestLookCloserIsNeverWrong(t *testing.T) {
	m := newMatch(t)
	for range 3 {
		mustAccept(t, step(m, tool("look-closer", "power")))
		wantResult(t, m, LogsOpened)
	}
	attack(t, m, "fog", "water", "")
	step(m, tool("look-closer", "water"))
	wantResult(t, m, LogsOpened)
	if len(m.s.Faults) != 0 {
		t.Fatal("fog was not cleared")
	}
}

func TestBuffersRunOutAndRecoverInOrder(t *testing.T) {
	m := newMatch(t)
	attack(t, m, "bad-update", "power", "")
	wantState(t, m, "metro", Working)
	advance(m, 1)
	wantState(t, m, "metro", Down)
	advance(m, 299)
	wantState(t, m, "exchange", Working)
	advance(m, 1)
	wantState(t, m, "exchange", Down)
	advance(m, 150)
	wantState(t, m, "water", Down)
	wantState(t, m, "hospital", Down)
	fillEnergy(m)
	step(m, tool("roll-back", "power"))
	wantState(t, m, "power", Working)
	wantState(t, m, "water", Down)
	advance(m, 1)
	wantState(t, m, "water", Working)
	wantState(t, m, "exchange", Working)
	wantState(t, m, "metro", Down)
	advance(m, 1)
	wantState(t, m, "metro", Working)

	// The tank is full again, not part empty.
	attack(t, m, "cut-the-cable", "water", "power")
	advance(m, 449)
	wantState(t, m, "water", Working)
	advance(m, 1)
	wantState(t, m, "water", Down)
}

func TestHospitalWaitsForWater(t *testing.T) {
	m := newMatch(t)
	attack(t, m, "expired-badge", "water", "")
	advance(m, 451)
	wantState(t, m, "hospital", Down)
	step(m, tool("renew-badge", "water"))
	wantState(t, m, "water", Working)
	wantState(t, m, "hospital", Down)
	advance(m, 1)
	wantState(t, m, "hospital", Working)
}

func TestEnergy(t *testing.T) {
	m := New(1, loadCards(t))
	advance(m, 69)
	if got := m.View(Fixer).Energy; got != 3 {
		t.Fatalf("energy after 6.9 s = %d, want 3", got)
	}
	advance(m, 1)
	if got := m.View(Fixer).Energy; got != 4 {
		t.Fatalf("energy after 7 s = %d, want 4", got)
	}
	advance(m, 2000)
	if got := m.View(Fixer).Energy; got != 10 {
		t.Fatalf("full energy = %d, want 10", got)
	}
	// Time spent full is not saved up.
	step(m, tool("look-closer", "power"))
	advance(m, 69)
	if got := m.View(Fixer).Energy; got != 9 {
		t.Fatalf("energy 6.9 s after spending = %d, want 9", got)
	}
	advance(m, 1)
	if got := m.View(Fixer).Energy; got != 10 {
		t.Fatalf("energy 7 s after spending = %d, want 10", got)
	}

	cfg := loadCards(t)
	cfg.Beginner = true
	m = New(1, cfg)
	advance(m, 79)
	if got := m.s.Energy; got != [2]int{3, 3} {
		t.Fatalf("beginner energy after 7.9 s = %v, want 3 each", got)
	}
	advance(m, 1)
	if got := m.s.Energy; got != [2]int{4, 4} {
		t.Fatalf("beginner energy after 8 s = %v, want 4 each", got)
	}
}

func TestNotEnoughEnergyChangesNothing(t *testing.T) {
	m := newMatch(t)
	m.s.Energy[keepers] = 2
	wantRefused(t, step(m, tool("add-servers", "power")), NotEnoughEnergy)
	if m.s.Energy[keepers] != 2 || len(m.s.Results) != 0 {
		t.Fatal("a refused tool changed the match")
	}
}

func TestPeople(t *testing.T) {
	m := newMatch(t)
	attack(t, m, "bad-update", "hospital", "")
	advance(m, 9)
	if got := m.s.People; got != 10_000_000-16_000 {
		t.Fatalf("people after 1 s = %d thousandths, want 9984000", got)
	}
	step(m, tool("roll-back", "hospital"))
	advance(m, 9)
	if got := m.s.People; got != 10_000_000-12_000 {
		t.Fatalf("people after 1 s of recovery = %d thousandths, want 9988000", got)
	}
	advance(m, 100)
	if got := m.View(Watcher).People; got != 10_000 {
		t.Fatalf("people = %d, want 10000", got)
	}
}

func TestChainDelaysTheRepair(t *testing.T) {
	m := newMatch(t)
	attack(t, m, "expired-badge", "water", "")
	advance(m, 29)
	fillEnergy(m)
	attack(t, m, "bad-update", "hospital", "")
	fillEnergy(m)
	step(m, tool("renew-badge", "water"))
	wantResult(t, m, Repairing)
	advance(m, 49)
	wantState(t, m, "water", Down)

	advance(m, 1)
	wantState(t, m, "water", Working)

	// A second correct tool is paid for, so it cannot be used as a free test.
	m = newMatch(t)
	attack(t, m, "pull-the-plug", "water", "")
	attack(t, m, "pull-the-plug", "hospital", "")
	fillEnergy(m)
	step(m, tool("restart", "water"))
	before := m.s.Energy[keepers]
	mustAccept(t, step(m, tool("add-servers", "water")))
	wantResult(t, m, AlreadyRepairing)
	if got := m.s.Energy[keepers]; got != before-3 {
		t.Fatalf("energy = %d, want %d", got, before-3)
	}
	if m.View(Fixer).Tools[m.cfg.toolIndex("add-servers")].LockedTicks != 0 {
		t.Fatal("a correct tool was locked")
	}
}

func TestChainExtendsTimedFaults(t *testing.T) {
	m := newMatch(t)
	attack(t, m, "rush-hour", "water", "")
	attack(t, m, "fog", "power", "")
	advance(m, 348)
	wantState(t, m, "water", Slow)
	advance(m, 1)
	wantState(t, m, "water", Working)
}

func TestWhatMakesAChain(t *testing.T) {
	type hit struct{ id, district, need string }
	cases := []struct {
		name  string
		gap   int
		first hit
		next  hit
		want  bool
	}{
		{"linked, in time", 30, hit{"pull-the-plug", "power", ""}, hit{"echo", "water", ""}, true},
		{"too late", 31, hit{"pull-the-plug", "power", ""}, hit{"echo", "water", ""}, false},
		{"not linked", 1, hit{"pull-the-plug", "exchange", ""}, hit{"echo", "water", ""}, false},
		{"same district", 1, hit{"pull-the-plug", "water", ""}, hit{"echo", "water", ""}, false},
		{"link counts as its dependent", 1, hit{"slow-road", "water", "power"}, hit{"echo", "hospital", ""}, true},
		{"link does not count as its need", 1, hit{"slow-road", "water", "power"}, hit{"echo", "exchange", ""}, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			m := newMatch(t)
			attack(t, m, c.first.id, c.first.district, c.first.need)
			advance(m, c.gap-1)
			attack(t, m, c.next.id, c.next.district, c.next.need)
			for _, f := range m.s.Faults {
				if f.Chained != c.want {
					t.Fatalf("faults = %+v, want chained = %v", m.s.Faults, c.want)
				}
			}
		})
	}
}

func TestAnAttackJoinsOnlyOneChain(t *testing.T) {
	m := newMatch(t)
	attack(t, m, "rush-hour", "power", "")
	attack(t, m, "fog", "water", "")
	attack(t, m, "pull-the-plug", "exchange", "")
	if m.s.Faults[2].Chained {
		t.Fatal("the first attack was used in two chains")
	}
	if f := m.s.Faults[0]; f.End-f.Start != 350 {
		t.Fatalf("rush-hour lasts %d ticks, want 350", f.End-f.Start)
	}
}

func TestHands(t *testing.T) {
	cfg := loadCards(t)
	for seed := range uint64(200) {
		m := New(seed, cfg)
		for _, role := range []Role{Planner, Trickster, Timer} {
			var ids []string
			for _, c := range m.View(role).Hand {
				ids = append(ids, c.ID)
			}
			if len(ids) != 4 {
				t.Fatalf("%s holds %v, want 4 cards", role, ids)
			}
			slices.Sort(ids)
			if len(slices.Compact(slices.Clone(ids))) != 4 {
				t.Fatalf("%s holds a duplicate: %v", role, ids)
			}
			if slices.Contains(ids, "fog") != (role == Trickster) {
				t.Fatalf("%s holds %v", role, ids)
			}
			if role != Planner && (slices.Contains(ids, "slow-road") || slices.Contains(ids, "cut-the-cable")) {
				t.Fatalf("%s holds a link card: %v", role, ids)
			}
		}
	}
}

func TestPlayedCardIsReplaced(t *testing.T) {
	m := newMatch(t)
	c := Command{Role: Trickster, Kind: PlayCard, Item: "fog", District: "water"}
	mustAccept(t, step(m, c))
	v := m.View(Trickster)
	if len(v.Hand) != 3 || !slices.Equal(v.NextCardTicks, []int{40}) {
		t.Fatalf("hand = %v, next = %v", v.Hand, v.NextCardTicks)
	}
	wantRefused(t, step(m, c), NotInHand)
	advance(m, 39)
	if v := m.View(Trickster); len(v.Hand) != 4 || !slices.ContainsFunc(v.Hand, func(c CardView) bool { return c.ID == "fog" }) {
		t.Fatalf("hand after 4 s = %v, want fog back", v.Hand)
	}
}

func TestSameAttackTwiceIsRefused(t *testing.T) {
	m := newMatch(t)
	attack(t, m, "slow-road", "hospital", "water")
	// The same card on another link is a different target.
	attack(t, m, "slow-road", "hospital", "power")
	hold(m, Planner, "slow-road")
	c := Command{Role: Planner, Kind: PlayCard, Item: "slow-road", District: "hospital", Need: "water"}
	wantRefused(t, step(m, c), AlreadyActive)
}

func TestRefusals(t *testing.T) {
	cases := []struct {
		name string
		c    Command
		want Reason
	}{
		{"breaker uses a tool", Command{Role: Timer, Kind: UseTool, Item: "restart", District: "power"}, NotYourRole},
		{"watcher uses a tool", Command{Role: Watcher, Kind: UseTool, Item: "restart", District: "power"}, NotYourRole},
		{"detective uses a tool", Command{Role: Detective, Kind: UseTool, Item: "restart", District: "power"}, NotYourRole},
		{"keeper plays a card", Command{Role: Fixer, Kind: PlayCard, Item: "echo", District: "power"}, NotYourRole},
		{"planner fakes", Command{Role: Planner, Kind: FakeSymptom, Item: "echo", District: "power"}, NotYourRole},
		{"timer fakes", Command{Role: Timer, Kind: FakeSymptom, Item: "echo", District: "power"}, NotYourRole},
		{"no role", Command{Kind: UseTool, Item: "restart", District: "power"}, NotYourRole},
		{"role out of range", Command{Role: 99, Kind: UseTool, Item: "restart", District: "power"}, NotYourRole},
		{"no kind", Command{Role: Fixer, Item: "restart", District: "power"}, NotYourRole},
		{"unknown tool", tool("hammer", "power"), UnknownItem},
		{"unknown district", tool("restart", "moon"), UnknownTarget},
		{"tool on a link", Command{Role: Fixer, Kind: UseTool, Item: "reroute", District: "water", Need: "power"}, UnknownTarget},
		{"unknown card", Command{Role: Timer, Kind: PlayCard, Item: "moon", District: "power"}, NotInHand},
		{"link card for the wrong role", Command{Role: Timer, Kind: PlayCard, Item: "slow-road", District: "water", Need: "power"}, NotInHand},
		{"unknown fake", fake("moon", "power"), UnknownItem},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			m := newMatch(t)
			wantRefused(t, step(m, c.c), c.want)
			if c.c.Role >= Watcher && c.c.Role <= Timer {
				if got := m.View(c.c.Role).Refused; len(got) != 1 || got[0].Reason != c.want {
					t.Fatalf("view shows refusals %v", got)
				}
			}
		})
	}

	m := newMatch(t)
	hold(m, Planner, "cut-the-cable")
	for _, need := range []string{"", "metro", "hospital"} {
		wantRefused(t, step(m, Command{Role: Planner, Kind: PlayCard, Item: "cut-the-cable", District: "hospital", Need: need}), UnknownTarget)
	}
}

func TestOnlyTheNextTickIsAccepted(t *testing.T) {
	m := newMatch(t)
	advance(m, 5)
	before := m.StateHash()
	for _, tick := range []int{-1, 0, 5, 7} {
		wantRefused(t, m.Step(tick, []Command{tool("look-closer", "power")}), WrongTick)
	}
	if m.StateHash() != before {
		t.Fatal("a wrong tick changed the match")
	}
}

func TestTheEnd(t *testing.T) {
	last := func(people int) *Match {
		m := newMatch(t)
		advance(m, m.cfg.matchTicks-1)
		m.s.People = people
		return m
	}

	t.Run("exactly 5000 is a Keeper win", func(t *testing.T) {
		m := last(5_001_000)
		attack(t, m, "bad-update", "power", "")
		if m.s.People != 5_000_000 || m.View(Fixer).Outcome != KeepersWin {
			t.Fatalf("people = %d, outcome = %s", m.s.People, m.View(Fixer).Outcome)
		}
	})
	t.Run("an attack on the last tick counts", func(t *testing.T) {
		m := last(5_000_000)
		attack(t, m, "bad-update", "power", "")
		if m.View(Fixer).Outcome != BreakersWin {
			t.Fatal("the last loss was ignored")
		}
	})
	t.Run("a fix on the last tick counts", func(t *testing.T) {
		m := newMatch(t)
		advance(m, m.cfg.matchTicks-2)
		attack(t, m, "bad-update", "power", "")
		m.s.People = 5_000_000
		step(m, tool("roll-back", "power"))
		// Metro still sees the old state for one tick and loses 700.
		if m.s.People != 4_999_300 || m.View(Fixer).Outcome != BreakersWin {
			t.Fatalf("people = %d, outcome = %s", m.s.People, m.View(Fixer).Outcome)
		}
	})
	t.Run("below 5000 ends at once", func(t *testing.T) {
		m := newMatch(t)
		m.s.People = 5_000_500
		events := attackEvents(t, m, "bad-update", "power")
		if m.View(Planner).Outcome != BreakersWin || events[len(events)-1].Kind != MatchEnded {
			t.Fatal("the match went on")
		}
		before := m.StateHash()
		wantRefused(t, step(m, tool("look-closer", "power")), MatchOver)
		if m.StateHash() != before {
			t.Fatal("a finished match changed")
		}
	})
}

func attackEvents(t *testing.T, m *Match, id, district string) []Event {
	t.Helper()
	hold(m, Planner, id)
	return step(m, Command{Role: Planner, Kind: PlayCard, Item: id, District: district})
}

// A fix and an attack on one tick must not make a chain hit the wrong fault.
func TestFaultIDsStayUnique(t *testing.T) {
	m := newMatch(t)
	attack(t, m, "pull-the-plug", "power", "")
	advance(m, 40) // past the chain window, so the fix is immediate
	hold(m, Planner, "rush-hour")
	hold(m, Timer, "echo")
	m.s.Energy = [2]int{10, 10}
	mustAccept(t, step(m,
		Command{Role: Planner, Kind: PlayCard, Item: "rush-hour", District: "metro"},
		tool("restart", "power"),
		Command{Role: Timer, Kind: PlayCard, Item: "echo", District: "water"},
	))
	if a, b := m.s.Faults[0], m.s.Faults[1]; a.ID == b.ID {
		t.Fatalf("two faults share id %d", a.ID)
	}
}
