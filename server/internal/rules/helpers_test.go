package rules

import (
	"encoding/json"
	"os"
	"reflect"
	"slices"
	"testing"
)

const cardsPath = "../../../rules/cards.yaml"

func readCards(t testing.TB) []byte {
	t.Helper()
	data, err := os.ReadFile(cardsPath)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func loadCards(t testing.TB) Config {
	t.Helper()
	cfg, err := Load(readCards(t))
	if err != nil {
		t.Fatal(err)
	}
	return cfg
}

func newMatch(t testing.TB) *Match {
	t.Helper()
	m := New(1, loadCards(t))
	fillEnergy(m)
	return m
}

func fillEnergy(m *Match) {
	m.s.Energy = [2]int{m.cfg.energyMax, m.cfg.energyMax}
}

// step runs the next tick.
func step(m *Match, cmds ...Command) []Event {
	return m.Step(m.s.Tick+1, cmds)
}

func advance(m *Match, ticks int) {
	for range ticks {
		step(m)
	}
}

// hold puts a card in a hand, so a test does not depend on the deal.
func hold(m *Match, role Role, id string) {
	hand := m.s.Hands[role]
	card := m.cfg.attackIndex(id)
	for _, s := range hand {
		if s.Card == card {
			return
		}
	}
	hand[len(hand)-1].Card = card
}

// attack plays a card on a district. A link card also needs the other end.
func attack(t testing.TB, m *Match, id, district, need string) {
	t.Helper()
	hold(m, Planner, id)
	c := Command{Role: Planner, Kind: PlayCard, Item: id, District: district, Need: need}
	mustAccept(t, step(m, c))
}

func tool(id, district string) Command {
	return Command{Role: Fixer, Kind: UseTool, Item: id, District: district}
}

func fake(id, district string) Command {
	return Command{Role: Trickster, Kind: FakeSymptom, Item: id, District: district}
}

func mustAccept(t testing.TB, events []Event) {
	t.Helper()
	for _, e := range events {
		if e.Kind == CommandRefused {
			t.Fatalf("command refused: %s", e.Reason)
		}
	}
}

func wantRefused(t testing.TB, events []Event, want Reason) {
	t.Helper()
	i := slices.IndexFunc(events, func(e Event) bool { return e.Kind == CommandRefused })
	if i < 0 {
		t.Fatalf("command accepted, want refusal %q", want)
	}
	if events[i].Reason != want {
		t.Fatalf("refused with %q, want %q", events[i].Reason, want)
	}
}

func wantResult(t testing.TB, m *Match, want Result) {
	t.Helper()
	results := m.View(Fixer).Results
	if len(results) == 0 {
		t.Fatalf("no tool result, want %q", want)
	}
	if got := results[len(results)-1].Result; got != want {
		t.Fatalf("tool result = %q, want %q", got, want)
	}
}

// stateOf returns a district's state as one role sees it.
func stateOf(t testing.TB, m *Match, role Role, district string) State {
	t.Helper()
	for _, d := range m.View(role).Districts {
		if d.ID == district {
			return d.State
		}
	}
	t.Fatalf("no district %q", district)
	return 0
}

func wantState(t testing.TB, m *Match, district string, want State) {
	t.Helper()
	if got := stateOf(t, m, Planner, district); got != want {
		t.Fatalf("tick %d: %s is %s, want %s", m.s.Tick, district, got, want)
	}
}

func clone(m *Match) *Match {
	c := &Match{cfg: m.cfg, s: m.s, before: slices.Clone(m.before)}
	unshare(reflect.ValueOf(&c.s).Elem())
	return c
}

// unshare copies every slice it can reach, including in fields added later.
func unshare(v reflect.Value) {
	switch v.Kind() {
	case reflect.Struct:
		for i := range v.NumField() {
			unshare(v.Field(i))
		}
	case reflect.Array:
		for i := range v.Len() {
			unshare(v.Index(i))
		}
	case reflect.Slice:
		if v.IsNil() {
			return
		}
		fresh := reflect.MakeSlice(v.Type(), v.Len(), v.Len())
		reflect.Copy(fresh, v)
		v.Set(fresh)
		if v.Type().Elem().Kind() == reflect.Slice {
			for i := range v.Len() {
				unshare(v.Index(i))
			}
		}
	}
}

func asJSON(t testing.TB, v any) string {
	t.Helper()
	data, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}
