package rules

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"math/rand/v2"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"testing"
)

const shards = 8

// inShards splits seeds across parallel subtests to keep the race run short.
func inShards(t *testing.T, seeds uint64, check func(t *testing.T, seed uint64)) {
	for s := range uint64(shards) {
		t.Run(strconv.FormatUint(s, 10), func(t *testing.T) {
			t.Parallel()
			for i := s; i < seeds; i += shards {
				// Large seeds, so that finding one in a view cannot be chance.
				check(t, 0x9e3779b97f4a7c15*(i+1))
			}
		})
	}
}

// These include values that no real player has.
var (
	anyRoles = []Role{0, Watcher, Detective, Fixer, Planner, Trickster, Timer, 7, 255}
	anyKinds = []Kind{0, PlayCard, UseTool, FakeSymptom, 4}
)

// randomCommands mixes sensible play with commands the engine must refuse.
func randomCommands(r *rand.Rand, m *Match) []Command {
	if r.IntN(12) != 0 {
		return nil
	}
	cmds := make([]Command, 1+r.IntN(3))
	for i := range cmds {
		cmds[i] = randomCommand(r, m)
	}
	return cmds
}

func randomCommand(r *rand.Rand, m *Match) Command {
	d := m.cfg.districts[r.IntN(len(m.cfg.districts))]
	c := Command{District: d.id}
	switch r.IntN(10) {
	case 0:
		return Command{Role: anyRoles[r.IntN(len(anyRoles))], Kind: anyKinds[r.IntN(len(anyKinds))], Item: "nonsense", District: "nowhere", Need: "power"}
	case 1:
		c.Role, c.Kind, c.Item = Trickster, FakeSymptom, m.cfg.attacks[r.IntN(len(m.cfg.attacks))].id
	case 2, 3, 4, 5:
		c.Role, c.Kind, c.Item = Fixer, UseTool, m.cfg.tools[r.IntN(len(m.cfg.tools))].id
	default:
		c.Role, c.Kind = breakerRoles[r.IntN(len(breakerRoles))], PlayCard
		hand := m.s.Hands[c.Role]
		card := hand[r.IntN(len(hand))].Card
		if card < 0 {
			return c
		}
		c.Item = m.cfg.attacks[card].id
		if m.cfg.attacks[card].onLink && len(d.needs) > 0 {
			c.Need = m.cfg.districts[d.needs[r.IntN(len(d.needs))]].id
		}
	}
	return c
}

func TestPropertySameInputsSameMatch(t *testing.T) {
	cfg := loadCards(t)
	inShards(t, 1000, func(t *testing.T, seed uint64) {
		r := rand.New(rand.NewPCG(seed, 1))
		first := New(seed, cfg)
		log := map[int][]Command{}
		events := sha256.New()
		for first.s.Outcome == Undecided {
			tick := first.s.Tick + 1
			if cmds := randomCommands(r, first); cmds != nil {
				log[tick] = cmds
			}
			if e := first.Step(tick, log[tick]); e != nil {
				_, _ = fmt.Fprintf(events, "%+v", e)
			}
		}

		second := New(seed, cfg)
		again := sha256.New()
		for second.s.Outcome == Undecided {
			tick := second.s.Tick + 1
			if e := second.Step(tick, log[tick]); e != nil {
				_, _ = fmt.Fprintf(again, "%+v", e)
			}
		}
		if first.StateHash() != second.StateHash() {
			t.Fatalf("seed %d: the same match ended in two different states", seed)
		}
		if string(events.Sum(nil)) != string(again.Sum(nil)) {
			t.Fatalf("seed %d: the same match gave different events", seed)
		}
	})
}

func TestPropertyLimits(t *testing.T) {
	cfg := loadCards(t)
	inShards(t, 200, func(t *testing.T, seed uint64) {
		empty, full := false, false
		cfg := cfg
		if seed%2 == 0 {
			// Play on past the usual end, or the city can never empty.
			cfg.winBelow = 0
			cfg.districts = slices.Clone(cfg.districts)
			for i := range cfg.districts {
				cfg.districts[i].lossDown *= 4
			}
		}
		r := rand.New(rand.NewPCG(seed, 2))
		m := New(seed, cfg)
		for m.s.Outcome == Undecided {
			var cmds []Command
			// Quiet spells let energy fill up. Constant play never would.
			if m.s.Tick%2000 >= 900 {
				cmds = randomCommands(r, m)
			}
			step(m, cmds...)
			empty = empty || m.s.People == 0
			full = full || m.s.Energy == [2]int{10, 10}
			if m.s.People < 0 || m.s.People > 10_000_000 {
				t.Fatalf("seed %d, tick %d: %d thousandths of people", seed, m.s.Tick, m.s.People)
			}
			for team, e := range m.s.Energy {
				if e < 0 || e > 10 {
					t.Fatalf("seed %d, tick %d: team %d has %d energy", seed, m.s.Tick, team, e)
				}
			}
		}
		// Without these, the test could pass without ever reaching a limit.
		if !full {
			t.Fatalf("seed %d: energy never filled up", seed)
		}
		if seed%2 == 0 && !empty {
			t.Fatalf("seed %d: the city never emptied", seed)
		}
	})
}

func TestPropertyEveryAttackCanBeFixed(t *testing.T) {
	cfg := loadCards(t)
	for _, a := range cfg.attacks {
		for _, d := range cfg.districts {
			needs := []string{""}
			if a.onLink {
				needs = nil
				for _, n := range d.needs {
					needs = append(needs, cfg.districts[n].id)
				}
			}
			for _, need := range needs {
				fixes := 0
				for _, tl := range cfg.tools {
					m := newMatch(t)
					attack(t, m, a.id, d.id, need)
					step(m, tool(tl.id, d.id))
					if len(m.s.Faults) == 0 {
						fixes++
					}
				}
				if fixes == 0 {
					t.Errorf("no tool fixes %s on %s %s", a.id, d.id, need)
				}
			}
		}
	}
}

// allowed lists every field of RoleView and who may ever see it filled in.
// Any field missing here fails the test, so new facts start out hidden.
var allowed = map[string][]Role{
	"Role":          {Watcher, Detective, Fixer, Planner, Trickster, Timer},
	"Tick":          {Watcher, Detective, Fixer, Planner, Trickster, Timer},
	"TicksLeft":     {Watcher, Detective, Fixer, Planner, Trickster, Timer},
	"People":        {Watcher, Detective, Fixer, Planner, Trickster, Timer},
	"Energy":        {Watcher, Detective, Fixer, Planner, Trickster, Timer},
	"Districts":     {Watcher, Detective, Fixer, Planner, Trickster, Timer},
	"Outcome":       {Watcher, Detective, Fixer, Planner, Trickster, Timer},
	"Refused":       {Watcher, Detective, Fixer, Planner, Trickster, Timer},
	"Symptoms":      {Watcher, Detective},
	"Readings":      {Watcher},
	"Links":         {Detective, Planner},
	"Logs":          {Detective},
	"Tools":         {Fixer},
	"Results":       {Fixer},
	"Hand":          {Planner, Trickster, Timer},
	"NextCardTicks": {Planner, Trickster, Timer},
	"Attacks":       {Planner, Trickster, Timer},
	"KeeperEnergy":  {Timer},
	"FakesLeft":     {Trickster},
}

var players = []Role{Watcher, Detective, Fixer, Planner, Trickster, Timer}

// secretChanges returns changes to a match that this role must not notice.
func secretChanges(role Role) map[string]func(*Match) {
	changes := map[string]func(*Match){
		"generator": func(m *Match) { m.s.Random ^= 0xdeadbeefcafef00d },
		"chains and repairs": func(m *Match) {
			for i := range m.s.Faults {
				m.s.Faults[i].Chained = !m.s.Faults[i].Chained
				m.s.Faults[i].RepairAt = m.s.Tick + 30
			}
			m.s.Recent = nil
		},
		"end of timed faults": func(m *Match) {
			for i := range m.s.Faults {
				if m.s.Faults[i].End > 0 {
					m.s.Faults[i].End += 7
				}
			}
		},
		"hands of others": func(m *Match) {
			for r := Planner; r <= Timer; r++ {
				if r == role {
					continue
				}
				for i := range m.s.Hands[r] {
					m.s.Hands[r][i].Card = (m.s.Hands[r][i].Card + 3) % len(m.cfg.attacks)
				}
			}
		},
	}
	if role <= Fixer {
		changes["breaker energy"] = func(m *Match) { m.s.Energy[breakers] = (m.s.Energy[breakers] + 3) % 11 }
		changes["fakes used"] = func(m *Match) { m.s.FakesUsed++ }
	} else {
		changes["locks, logs, results and fakes"] = func(m *Match) {
			for i := range m.s.LockedUntil {
				m.s.LockedUntil[i] = m.s.Tick + 9
			}
			for i := range m.s.LogsUntil {
				m.s.LogsUntil[i] = m.s.Tick + 9
			}
			m.s.Results = append(m.s.Results, ToolResult{Tick: 1, Tool: "restart", District: "water", Result: WrongTool})
			m.s.Fakes = append(m.s.Fakes, faked{Attack: 0, District: 1, Start: m.s.Tick, End: m.s.Tick + 9})
		}
	}
	if role == Fixer || role == Watcher {
		changes["open logs"] = func(m *Match) {
			for i := range m.s.LogsUntil {
				m.s.LogsUntil[i] = m.s.Tick + 9
			}
		}
	}
	if role == Fixer {
		changes["cause of a slow district"] = func(m *Match) {
			a, b := m.cfg.attackIndex("pull-the-plug"), m.cfg.attackIndex("empty-shelves")
			swap := func(x *int) {
				switch *x {
				case a:
					*x = b
				case b:
					*x = a
				}
			}
			for i := range m.s.Faults {
				swap(&m.s.Faults[i].Attack)
			}
			for i := range m.s.Fakes {
				swap(&m.s.Fakes[i].Attack)
			}
		}
	}
	if role == Planner || role == Trickster {
		changes["keeper energy"] = func(m *Match) { m.s.Energy[keepers] = (m.s.Energy[keepers] + 3) % 11 }
	}
	if role == Trickster || role == Timer {
		changes["attacked link"] = func(m *Match) {
			for i, f := range m.s.Faults {
				if f.Need >= 0 {
					needs := m.cfg.districts[f.District].needs
					m.s.Faults[i].Need = needs[(m.cfg.needIndex(f.District, f.Need)+1)%len(needs)]
				}
			}
		}
	}
	if role == Planner || role == Timer {
		changes["fakes used"] = func(m *Match) { m.s.FakesUsed++ }
	}
	return changes
}

func TestPropertyViewsHideSecrets(t *testing.T) {
	cfg := loadCards(t)

	// Events are the full server record. No view may carry one.
	view := reflect.TypeFor[RoleView]()
	for i := range view.NumField() {
		f := view.Field(i)
		if _, ok := allowed[f.Name]; !ok {
			t.Errorf("RoleView.%s is not on the allowed list", f.Name)
		}
		if ft := f.Type; ft == reflect.TypeFor[Event]() || (ft.Kind() == reflect.Slice && ft.Elem() == reflect.TypeFor[Event]()) {
			t.Errorf("RoleView.%s carries server events", f.Name)
		}
	}

	inShards(t, 64, func(t *testing.T, seed uint64) {
		r := rand.New(rand.NewPCG(seed, 3))
		m := New(seed, cfg)
		for m.s.Outcome == Undecided {
			step(m, randomCommands(r, m)...)
			// A prime, so samples do not keep landing on the same point of a timer.
			if m.s.Tick%97 != 0 && m.s.Outcome == Undecided {
				continue
			}
			for _, role := range players {
				checkFields(t, m, role)
				checkValues(t, m, role, seed)
				checkUnnoticed(t, m, role, r)
			}
		}
	})
}

func checkFields(t *testing.T, m *Match, role Role) {
	t.Helper()
	v := reflect.ValueOf(m.View(role))
	for i := range v.NumField() {
		name := v.Type().Field(i).Name
		if v.Field(i).IsZero() {
			continue
		}
		ok := false
		for _, r := range allowed[name] {
			ok = ok || r == role
		}
		if !ok {
			t.Fatalf("tick %d: %s sees %s", m.s.Tick, role, name)
		}
	}
}

func checkValues(t *testing.T, m *Match, role Role, seed uint64) {
	t.Helper()
	text := asJSON(t, m.View(role))
	hash := m.StateHash()
	secrets := []string{
		strconv.FormatUint(seed, 10),
		strconv.FormatUint(m.s.Random, 10),
		hex.EncodeToString(hash[:]),
	}
	if role <= Fixer {
		for _, a := range m.cfg.attacks {
			secrets = append(secrets, a.id)
			if role == Fixer {
				secrets = append(secrets, a.symptom)
			}
		}
	}
	if role != Planner && role <= Timer && role >= Trickster {
		for _, a := range m.cfg.attacks {
			if a.onLink {
				// They may know the attack is active, but not hold its card.
				for _, c := range m.View(role).Hand {
					if c.ID == a.id {
						t.Fatalf("%s holds %s", role, a.id)
					}
				}
			}
		}
		for _, a := range m.View(role).Attacks {
			if a.Need != "" {
				t.Fatalf("%s sees the link behind %s", role, a.Attack)
			}
		}
	}
	for _, s := range secrets {
		if strings.Contains(text, s) {
			t.Fatalf("tick %d: %s's view contains %q", m.s.Tick, role, s)
		}
	}
}

// checkUnnoticed changes a secret and requires the same view, and the same
// answer to whatever the player tries next.
func checkUnnoticed(t *testing.T, m *Match, role Role, r *rand.Rand) {
	t.Helper()
	before := asJSON(t, m.View(role))
	var tries []Command
	var answers []Reason
	for range 4 {
		c := randomCommand(r, m)
		c.Role = role
		tries = append(tries, c)
		answer := refusal(clone(m), c)
		if !mayUse(role, c.Kind) && answer != NotYourRole {
			t.Fatalf("tick %d: %s may not send %+v, but the answer was %q", m.s.Tick, role, c, answer)
		}
		answers = append(answers, answer)
	}
	for name, change := range secretChanges(role) {
		changed := clone(m)
		change(changed)
		if got := asJSON(t, changed.View(role)); got != before {
			t.Fatalf("tick %d: %s can see a change in %s:\n%s\n%s", m.s.Tick, role, name, before, got)
		}
		for i, c := range tries {
			if got := refusal(clone(changed), c); got != answers[i] {
				t.Fatalf("tick %d: %s tried %+v: refusal %q became %q after a change in %s", m.s.Tick, role, c, answers[i], got, name)
			}
		}
	}
}

func mayUse(role Role, kind Kind) bool {
	switch kind {
	case PlayCard:
		return role == Planner || role == Trickster || role == Timer
	case UseTool:
		return role == Fixer
	case FakeSymptom:
		return role == Trickster
	}
	return false
}

// refusal runs one command without the clock moving.
func refusal(m *Match, c Command) Reason {
	reason, _ := m.apply(c, nil)
	return reason
}
