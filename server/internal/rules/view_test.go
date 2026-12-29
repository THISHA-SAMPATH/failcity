package rules

import (
	"reflect"
	"slices"
	"testing"
)

func symptomsOf(v RoleView, district string) []string {
	var out []string
	for _, s := range v.Symptoms {
		if s.District == district {
			out = append(out, s.Code)
		}
	}
	return out
}

func readingsOf(v RoleView, district string) []string {
	for _, r := range v.Readings {
		if r.District == district {
			return r.Codes
		}
	}
	return nil
}

func TestReadings(t *testing.T) {
	m := newMatch(t)
	attack(t, m, "slow-leak", "water", "")
	if got := readingsOf(m.View(Watcher), "water"); !slices.Equal(got, []string{"errors-high", "servers-low", "version-new"}) {
		t.Fatalf("readings while down = %v", got)
	}
	advance(m, 100)
	if got := readingsOf(m.View(Watcher), "water"); !slices.Equal(got, []string{"servers-low", "version-new"}) {
		t.Fatalf("readings while running = %v", got)
	}
	attack(t, m, "fog", "water", "")
	if got := readingsOf(m.View(Watcher), "water"); !slices.Equal(got, []string{"no-data"}) {
		t.Fatalf("readings in fog = %v", got)
	}
}

func TestDistrictDownThroughANeighbour(t *testing.T) {
	m := newMatch(t)
	attack(t, m, "bad-update", "power", "")
	advance(m, 1)
	if got := readingsOf(m.View(Watcher), "metro"); !slices.Equal(got, []string{"errors-high"}) {
		t.Fatalf("metro readings = %v", got)
	}
	step(m, tool("look-closer", "metro"))
	if got := m.View(Detective).Logs; len(got) != 1 || !slices.Equal(got[0].Codes, []string{"neighbour-timeout"}) {
		t.Fatalf("metro logs = %+v", got)
	}
}

func TestLogsOpenForTwentySeconds(t *testing.T) {
	m := newMatch(t)
	attack(t, m, "expired-badge", "water", "")
	if got := m.View(Detective).Logs; len(got) != 0 {
		t.Fatalf("logs are open without the tool: %+v", got)
	}
	step(m, tool("look-closer", "water"))
	want := []LogView{{District: "water", Codes: []string{"connection-refused", "request-failed"}, TicksLeft: 200}}
	if got := m.View(Detective).Logs; !reflect.DeepEqual(got, want) {
		t.Fatalf("logs = %+v, want %+v", got, want)
	}
	advance(m, 199)
	if len(m.View(Detective).Logs) != 1 {
		t.Fatal("logs closed early")
	}
	advance(m, 1)
	if len(m.View(Detective).Logs) != 0 {
		t.Fatal("logs stayed open")
	}
}

func TestLinkFaultShowsOnItsDependent(t *testing.T) {
	m := newMatch(t)
	attack(t, m, "slow-road", "hospital", "water")
	for _, role := range []Role{Watcher, Detective} {
		v := m.View(role)
		if got := symptomsOf(v, "hospital"); !slices.Equal(got, []string{"slow-but-healthy"}) || len(v.Symptoms) != 1 {
			t.Fatalf("%s sees %+v", role, v.Symptoms)
		}
	}
	if got := m.View(Planner).Attacks; got[0].Need != "water" {
		t.Fatalf("planner sees %+v", got)
	}
	for _, role := range []Role{Trickster, Timer} {
		if got := m.View(role).Attacks; len(got) != 1 || got[0].District != "hospital" || got[0].Need != "" {
			t.Fatalf("%s sees %+v", role, got)
		}
	}
}

func TestCluesTogetherNameTheAttack(t *testing.T) {
	seen := map[string]string{}
	for _, a := range loadCards(t).attacks {
		clues := asJSON(t, [][]string{a.readings, a.downReadings, a.logs})
		if other := seen[clues]; other != "" {
			t.Errorf("%s and %s give the same clues", a.id, other)
		}
		seen[clues] = a.id
	}
}

func TestViewOfAnUnknownRoleIsEmpty(t *testing.T) {
	m := newMatch(t)
	for _, role := range []Role{0, 7, 255} {
		if got := m.View(role); !reflect.DeepEqual(got, RoleView{}) {
			t.Fatalf("role %d sees %+v", role, got)
		}
	}
}

// A fake must look exactly like the real thing while it lasts.
func TestFakeLooksReal(t *testing.T) {
	cfg := loadCards(t)
	const twentySeconds = 200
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
				actual, faked := newMatch(t), newMatch(t)
				attack(t, actual, a.id, d.id, need)
				mustAccept(t, step(faked, fake(a.id, d.id)))
				for i := range twentySeconds {
					want, got := stateOf(t, actual, Fixer, d.id), stateOf(t, faked, Fixer, d.id)
					if got != want {
						t.Fatalf("%s on %s (%s), tick %d: fake shows %s, real shows %s", a.id, d.id, need, i, got, want)
					}
					rv, fv := actual.View(Detective), faked.View(Detective)
					if !slices.Equal(symptomsOf(rv, d.id), symptomsOf(fv, d.id)) {
						t.Fatalf("%s on %s, tick %d: symptoms differ: %v and %v", a.id, d.id, i, rv.Symptoms, fv.Symptoms)
					}
					step(actual)
					step(faked)
				}
				if v := faked.View(Detective); len(v.Symptoms) != 0 || stateOf(t, faked, Fixer, d.id) != Working {
					t.Fatalf("%s on %s: the fake outlived 20 s", a.id, d.id)
				}
			}
		}
	}
}

func TestFakeBesideARealFault(t *testing.T) {
	m := newMatch(t)
	attack(t, m, "pull-the-plug", "water", "")
	mustAccept(t, step(m, fake("echo", "water")))
	// A real echo would be Down here, because of the other fault.
	if got := stateOf(t, m, Watcher, "water"); got != Down {
		t.Fatalf("Keepers see %s, want down", got)
	}
	wantState(t, m, "water", Slow)

	m = newMatch(t)
	attack(t, m, "bad-update", "water", "")
	mustAccept(t, step(m, fake("pull-the-plug", "water")))
	if got := stateOf(t, m, Watcher, "water"); got != Down {
		t.Fatalf("the fake hid a worse state: Keepers see %s", got)
	}
}

func TestFakeDoesNoHarm(t *testing.T) {
	m := newMatch(t)
	mustAccept(t, step(m, fake("bad-update", "power")))
	advance(m, 10)
	if got := stateOf(t, m, Fixer, "power"); got != Down {
		t.Fatalf("Keepers see %s, want down", got)
	}
	for _, role := range []Role{Planner, Trickster, Timer} {
		if got := stateOf(t, m, role, "power"); got != Working {
			t.Fatalf("%s sees %s, want working", role, got)
		}
	}
	if got := stateOf(t, m, Fixer, "metro"); got != Working {
		t.Fatalf("the fake spread: metro is %s", got)
	}
	if m.s.People != 10_000_000 {
		t.Fatal("people left because of a fake")
	}
	if got := readingsOf(m.View(Watcher), "power"); len(got) != 0 {
		t.Fatalf("readings = %v, want normal", got)
	}
	step(m, tool("look-closer", "power"))
	if got := m.View(Detective).Logs; len(got) != 1 || len(got[0].Codes) != 0 {
		t.Fatalf("logs = %+v, want open and clean", got)
	}
	step(m, tool("roll-back", "power"))
	wantResult(t, m, WrongTool)
	if m.View(Trickster).FakesLeft != 0 {
		t.Fatal("the fake was not used up")
	}
	wantRefused(t, step(m, fake("echo", "water")), FakeUsed)
}
