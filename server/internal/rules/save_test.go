package rules

import (
	"math/rand/v2"
	"reflect"
	"testing"
)

// The match that was saved and brought back must go on like the one that was
// never interrupted.
func TestPropertyARestoredMatchGoesOnTheSame(t *testing.T) {
	cfg := loadCards(t)
	inShards(t, 40, func(t *testing.T, seed uint64) {
		cfg := cfg
		cfg.Beginner = seed%3 == 0
		r := rand.New(rand.NewPCG(seed, 5))
		first := New(seed, cfg)
		second := New(seed, cfg)
		for first.s.Outcome == Undecided {
			if r.IntN(40) == 0 || first.s.Tick < 3 {
				data, err := second.Save()
				if err != nil {
					t.Fatal(err)
				}
				if second, err = Restore(data, cfg); err != nil {
					t.Fatal(err)
				}
			}
			tick := first.s.Tick + 1
			cmds := randomCommands(r, first)
			want, got := first.Step(tick, cmds), second.Step(tick, cmds)
			if !reflect.DeepEqual(want, got) {
				t.Fatalf("seed %d, tick %d: %v after a restore, want %v", seed, tick, got, want)
			}
			if first.StateHash() != second.StateHash() {
				t.Fatalf("seed %d, tick %d: a restore changed the match", seed, tick)
			}
		}
	})
}

func TestRestoreRefusesWhatDoesNotFit(t *testing.T) {
	cfg := loadCards(t)
	good, err := New(1, cfg).Save()
	if err != nil {
		t.Fatal(err)
	}
	for name, data := range map[string]string{"nothing": "", "half": string(good[:len(good)/2]), "empty": "{}", "strange": `{"Colour":1}`} {
		if _, err := Restore([]byte(data), cfg); err == nil {
			t.Errorf("%s was accepted", name)
		}
	}
}

func TestFingerprint(t *testing.T) {
	cfg := loadCards(t)
	same := loadCards(t)
	same.Beginner = true
	other := loadCards(t)
	other.attacks[0].cost++
	if cfg.Fingerprint() != same.Fingerprint() || cfg.Fingerprint() == other.Fingerprint() {
		t.Error("the fingerprint must follow the cards and nothing else")
	}
}
