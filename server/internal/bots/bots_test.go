package bots

import (
	"io/fs"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"

	"failcity/server/internal/rules"
)

func read(t testing.TB, name string) []byte {
	t.Helper()
	data, err := fs.ReadFile(os.DirFS("../../../rules"), name)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func load(t testing.TB) (rules.Config, []Level) {
	t.Helper()
	cfg, err := rules.Load(read(t, "cards.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	levels, err := Load(read(t, "bots.yaml"), cfg.Guide())
	if err != nil {
		t.Fatal(err)
	}
	return cfg, levels
}

type sent struct {
	tick int
	cmd  rules.Command
}

// play runs one match and returns every command, every event and the match.
func play(cfg rules.Config, seed uint64, keepers, breakers Level) ([]sent, []rules.Event, *rules.Match) {
	m := rules.New(seed, cfg)
	table := NewTable(seed, cfg.Guide(), keepers, breakers)
	var cmds []sent
	var events []rules.Event
	for tick := 1; ; tick++ {
		next := table.Next(tick, m.View)
		for _, c := range next {
			cmds = append(cmds, sent{tick, c})
		}
		step := m.Step(tick, next)
		events = append(events, step...)
		if n := len(step); n > 0 && step[n-1].Kind == rules.MatchEnded {
			return cmds, events, m
		}
	}
}

func TestSameSeedSameMatch(t *testing.T) {
	t.Parallel()
	cfg, levels := load(t)
	for _, l := range levels {
		for seed := range uint64(5) {
			_, e1, a := play(cfg, seed, l, l)
			_, e2, b := play(cfg, seed, l, l)
			if a.StateHash() != b.StateHash() || !reflect.DeepEqual(e1, e2) {
				t.Fatalf("%s, seed %d: two different matches", l.ID, seed)
			}
		}
		_, e1, _ := play(cfg, 1, l, l)
		_, e2, _ := play(cfg, 2, l, l)
		if reflect.DeepEqual(e1, e2) {
			t.Fatalf("%s: different seeds gave the same match", l.ID)
		}
	}
}

func TestBotsOnlyDoWhatTheirRoleMay(t *testing.T) {
	t.Parallel()
	cfg, levels := load(t)
	seen := map[rules.Role]bool{}
	for _, l := range levels {
		for seed := range uint64(20) {
			cmds, events, _ := play(cfg, seed, l, l)
			for _, s := range cmds {
				seen[s.cmd.Role] = true
			}
			for _, e := range events {
				if e.Kind != rules.CommandRefused {
					continue
				}
				// Teammates share energy, so two may spend the same points or
				// play the same card at once. Nothing else should be refused.
				if e.Reason != rules.NotEnoughEnergy && e.Reason != rules.AlreadyActive {
					t.Fatalf("%s, seed %d: %s sent %s on %s: %s", l.ID, seed, e.Role, e.Item, e.District, e.Reason)
				}
			}
		}
	}
	for _, r := range []rules.Role{rules.Fixer, rules.Planner, rules.Trickster, rules.Timer} {
		if !seen[r] {
			t.Errorf("the %s bot never did anything", r)
		}
	}
}

// Each seat may look only through its own role's view.
func TestEachSeatGetsOnlyItsOwnView(t *testing.T) {
	t.Parallel()
	cfg, levels := load(t)
	m := rules.New(1, cfg)
	table := NewTable(1, cfg.Guide(), levels[0], levels[0])
	var asked []rules.Role
	for tick := 1; tick <= glanceTicks; tick++ {
		m.Step(tick, table.Next(tick, func(r rules.Role) rules.RoleView {
			asked = append(asked, r)
			return m.View(r)
		}))
	}
	slices.Sort(asked)
	want := []rules.Role{rules.Watcher, rules.Detective, rules.Fixer, rules.Planner, rules.Trickster, rules.Timer}
	if !slices.Equal(asked, want) {
		t.Fatalf("asked for the views of %v, want one each of %v", asked, want)
	}
}

func TestCallsStayInTheTeam(t *testing.T) {
	t.Parallel()
	cfg, levels := load(t)
	table := NewTable(1, cfg.Guide(), levels[0], levels[0])
	table.send(rules.Watcher, Call{Kind: UseTool, District: "water", Tool: "restart"}, 0)
	table.send(rules.Planner, Call{Kind: Strike, District: "water"}, 0)
	for _, s := range table.seats {
		heard := s.hear(1000)
		for _, c := range heard {
			if keeper(c.From) != keeper(s.role) {
				t.Errorf("%s heard %s", s.role, c.From)
			}
			if c.From == s.role {
				t.Errorf("%s heard its own call", s.role)
			}
		}
		wantHeard := s.role != rules.Watcher && s.role != rules.Planner
		if (len(heard) > 0) != wantHeard {
			t.Errorf("%s heard %v", s.role, heard)
		}
	}
}

// No Keeper team can fix anything faster than its shortest delays allow.
func TestKeepersNeedTimeToReact(t *testing.T) {
	t.Parallel()
	cfg, levels := load(t)
	for _, l := range levels {
		least := l.Notice.Min + l.Talk.Min + l.Act.Min
		used := 0
		for seed := range uint64(20) {
			_, events, _ := play(cfg, seed, l, l)
			first := -1
			for _, e := range events {
				if first < 0 && (e.Kind == rules.AttackPlayed || e.Kind == rules.FakeShown) {
					first = e.Tick
				}
				if e.Kind != rules.ToolUsed {
					continue
				}
				used++
				if first < 0 || e.Tick-first < least {
					t.Fatalf("%s, seed %d: a tool was used at %d, but the first trouble was at %d", l.ID, seed, e.Tick, first)
				}
			}
		}
		if used == 0 {
			t.Errorf("%s: no tool was ever used", l.ID)
		}
	}
}

func TestBetterLevelsDoBetter(t *testing.T) {
	t.Parallel()
	cfg, levels := load(t)
	const matches = 60
	left := func(keepers, breakers Level) int {
		total := 0
		for seed := range uint64(matches) {
			_, _, m := play(cfg, seed, keepers, breakers)
			total += m.View(rules.Watcher).People
		}
		return total / matches
	}
	easy, normal, hard := levels[0], levels[1], levels[2]
	even := left(normal, normal)
	if a, b, c := left(easy, normal), even, left(hard, normal); a >= b || b >= c {
		t.Errorf("people left with easy, normal and hard Keepers: %d, %d, %d", a, b, c)
	}
	if a, b, c := left(normal, easy), even, left(normal, hard); a <= b || b <= c {
		t.Errorf("people left with easy, normal and hard Breakers: %d, %d, %d", a, b, c)
	}
}

func TestWatcherSpotsAFake(t *testing.T) {
	t.Parallel()
	cfg, levels := load(t)
	hard := levels[2]
	hard.Mistake = 0
	m := rules.New(1, cfg)
	m.Step(1, []rules.Command{{Role: rules.Trickster, Kind: rules.FakeSymptom, Item: "expired-badge", District: "water"}})
	w := &caller{mind: newMind(rules.Watcher, cfg.Guide(), hard, 1)}
	for tick := 2; tick < 190; tick++ {
		if _, calls := w.look(m.View(rules.Watcher), nil); len(calls) > 0 {
			if calls[0].Kind != FalseAlarm || calls[0].District != "water" {
				t.Fatalf("the Watcher called %+v for a fake", calls[0])
			}
			return
		}
		m.Step(tick, nil)
	}
	t.Fatal("the Watcher said nothing")
}

func TestBadBotFiles(t *testing.T) {
	t.Parallel()
	cfg, _ := load(t)
	good := string(read(t, "bots.yaml"))
	for name, change := range map[string][2]string{
		"unknown field":      {"aim_percent", "aim_procent"},
		"percent over 100":   {"mistake_percent: 15", "mistake_percent: 101"},
		"longest is shorter": {"[10, 22]", "[22, 10]"},
		"one number only":    {"[10, 22]", "[10]"},
		"zero time":          {"[10, 22]", "[0, 22]"},
		"level listed twice": {"id: normal", "id: easy"},
	} {
		bad := strings.Replace(good, change[0], change[1], 1)
		if bad == good {
			t.Fatalf("%s: nothing was changed", name)
		}
		if _, err := Load([]byte(bad), cfg.Guide()); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	if _, err := Load([]byte("levels: []"), cfg.Guide()); err == nil {
		t.Error("no levels: accepted")
	}
}

func TestAPersonCanTakeASeat(t *testing.T) {
	t.Parallel()
	cfg, levels := load(t)
	m := rules.New(3, cfg)
	table := NewTable(3, cfg.Guide(), levels[2], levels[2])
	table.Leave(rules.Fixer)
	calls := 0
	for tick := 1; tick <= 1200; tick++ {
		cmds := table.Next(tick, m.View)
		for _, c := range cmds {
			if c.Role == rules.Fixer {
				t.Fatal("the bot played a person's seat")
			}
		}
		m.Step(tick, cmds)
		for _, c := range table.Heard(rules.Fixer, tick) {
			calls++
			if !keeper(c.From) {
				t.Fatalf("the Fixer heard the %s", c.From)
			}
		}
	}
	if calls == 0 {
		t.Error("the bots told the person nothing")
	}

	// A bot listens to a person at once: they have already taken their time.
	table.Leave(rules.Watcher)
	table.Return(rules.Fixer, m.View(rules.Fixer))
	table.Say(rules.Watcher, Call{Kind: LookAt, District: "water"}, 1200)
	if got := table.Heard(rules.Fixer, 1200); len(got) == 0 || got[len(got)-1].From != rules.Watcher {
		t.Errorf("the Fixer bot heard %v", got)
	}
}

// A bot that takes over late has a fresh start: it neither acts at once nor
// complains about tools that were used before it came.
func TestALateBotStartsFresh(t *testing.T) {
	t.Parallel()
	cfg, levels := load(t)
	m := rules.New(1, cfg)
	table := NewTable(1, cfg.Guide(), levels[2], levels[2])
	for r := rules.Watcher; r <= rules.Timer; r++ {
		table.Leave(r)
	}
	for tick := 1; tick <= 600; tick++ {
		var cmds []rules.Command
		if tick == 1 {
			cmds = []rules.Command{{Role: rules.Fixer, Kind: rules.UseTool, Item: "restart", District: "water"}}
		}
		m.Step(tick, cmds)
	}
	if r := m.View(rules.Fixer).Results; len(r) != 1 || r[0].Result != rules.WrongTool {
		t.Fatalf("results are %v, want one wrong tool", r)
	}
	for r := rules.Watcher; r <= rules.Timer; r++ {
		table.Return(r, m.View(r))
	}
	for tick := 601; tick <= 600+levels[2].Think.Min; tick++ {
		cmds := table.Next(tick, m.View)
		if len(cmds) > 0 {
			t.Fatalf("tick %d: a new bot acted at once: %v", tick, cmds)
		}
		m.Step(tick, cmds)
	}
	if got := table.Heard(rules.Watcher, 5000); len(got) > 0 {
		t.Errorf("a new Fixer bot complained about old tools: %v", got)
	}
}
