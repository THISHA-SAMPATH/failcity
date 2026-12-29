package rules

import (
	"strings"
	"testing"
)

func TestGuideCoversEveryCardButNoLinks(t *testing.T) {
	cfg := loadCards(t)
	g := cfg.Guide()
	if len(g.Attacks) != 10 || len(g.Tools) != 8 || len(g.Districts) != 5 {
		t.Fatalf("guide has %d attacks, %d tools, %d districts", len(g.Attacks), len(g.Tools), len(g.Districts))
	}
	for _, a := range g.Attacks {
		if len(a.FixedBy) == 0 || a.Symptom == "" {
			t.Errorf("%s: the guide does not say how to spot or fix it", a.ID)
		}
	}
	// Only the Detective and the Planner may know the links.
	if text := asJSON(t, g.Districts); strings.Contains(text, "Need") {
		t.Errorf("the guide gives away links: %s", text)
	}
}

func TestGuideCannotChangeTheRules(t *testing.T) {
	cfg := loadCards(t)
	g := cfg.Guide()
	g.Attacks[0].Readings[0] = "changed"
	g.Attacks[0].FixedBy[0] = "changed"
	if again := cfg.Guide(); again.Attacks[0].Readings[0] == "changed" || again.Attacks[0].FixedBy[0] == "changed" {
		t.Fatal("changing a guide changed the rules")
	}
}
