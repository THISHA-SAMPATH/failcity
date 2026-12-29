package rules

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
)

func TestLoadRealCards(t *testing.T) {
	cfg := loadCards(t)
	if len(cfg.attacks) != 10 || len(cfg.tools) != 8 || len(cfg.districts) != 5 {
		t.Fatalf("got %d attacks, %d tools, %d districts, want 10, 8, 5",
			len(cfg.attacks), len(cfg.tools), len(cfg.districts))
	}
	hospital := cfg.districts[cfg.districtIndex("hospital")]
	if hospital.lossDown != 1600 || hospital.lossSlow != 800 || hospital.buffer != 450 {
		t.Fatalf("hospital = %+v", hospital)
	}
	// 3.5 a second must survive as a whole number.
	if got := cfg.districts[cfg.districtIndex("metro")].lossSlow; got != 350 {
		t.Fatalf("metro slow loss = %d thousandths a tick, want 350", got)
	}
}

func TestLoadRejectsBadFiles(t *testing.T) {
	good := string(readCards(t))
	cases := []struct {
		name, old, new, want string
	}{
		{"unknown field", "match: {", "match: {colour: 1, ", "colour"},
		{"not a number", "seconds: 600", "seconds: soon", "soon"},
		{"missing number", "seconds: 600, ", "", "match.seconds"},
		{"negative number", "start_population: 10000", "start_population: -1", "match.start_population"},
		{"start above max", "start: 3, max: 10", "start: 11, max: 10", "energy.start"},
		{"duplicate district", "{id: exchange,", "{id: power,", `"power" is listed twice`},
		{"unknown need", `needs: ["power", "water"]`, `needs: ["power", "moon"]`, `"moon"`},
		{"dependency loop", "{id: power, needs: []", `{id: power, needs: ["hospital"]`, "depend on each other in a loop"},
		{"missing buffer", "buffer_seconds: 30, ", "", "exchange: buffer_seconds"},
		{"uneven rate", "loss_per_second_down: 16", "loss_per_second_down: 16.001", "hospital: loss_per_second_down"},
		{"too many decimals", "loss_per_second_down: 16", "loss_per_second_down: 16.0001", "16.0001"},
		{"unknown tool", "fixed_by: [renew-badge]", "fixed_by: [hammer]", `"hammer"`},
		{"no fix", "fixed_by: [renew-badge]", "fixed_by: []", "expired-badge: no tool fixes it"},
		{"cost too high", "{id: echo, cost: 3", "{id: echo, cost: 11", "echo: cost"},
		{"bad state", "{id: echo, cost: 3, target: district, state: slow", "{id: echo, cost: 3, target: district, state: sad", `"sad"`},
		{"bad target", "{id: echo, cost: 3, target: district", "{id: echo, cost: 3, target: moon", `"moon"`},
		{"bad role", "dealt_to: [trickster]", "dealt_to: [fixer]", `"fixer"`},
		{"code names its attack", "symptom: small-grew-huge", "symptom: loud-echo", "gives away"},
		{"reading names an attack", "readings: [no-data]", "readings: [fog-data]", "gives away"},
		{"bad id", "{id: echo,", `{id: "Echo!",`, "Echo!"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if !strings.Contains(good, c.old) {
				t.Fatalf("cards.yaml no longer contains %q", c.old)
			}
			_, err := Load([]byte(strings.Replace(good, c.old, c.new, 1)))
			if err == nil {
				t.Fatal("bad file was accepted")
			}
			if !strings.Contains(err.Error(), c.want) {
				t.Fatalf("error %q does not mention %q", err, c.want)
			}
		})
	}
	for name, data := range map[string]string{"empty": "", "second document": good + "\n---\nmatch: {}\n"} {
		if _, err := Load([]byte(data)); err == nil {
			t.Errorf("%s file was accepted", name)
		}
	}
}

func TestEveryIDHasText(t *testing.T) {
	data, err := os.ReadFile("../../../locales/en.json")
	if err != nil {
		t.Fatal(err)
	}
	var text map[string]string
	if err := json.Unmarshal(data, &text); err != nil {
		t.Fatal(err)
	}
	need := func(key string) {
		if text[key] == "" {
			t.Errorf("en.json has no %q", key)
		}
	}
	cfg := loadCards(t)
	for _, d := range cfg.districts {
		need("district." + d.id)
	}
	for _, tl := range cfg.tools {
		need("tool." + tl.id + ".name")
		need("tool." + tl.id + ".effect")
		need("tool." + tl.id + ".real_name")
	}
	readings, logs := cfg.neighbourReadings, cfg.neighbourLogs
	for _, a := range cfg.attacks {
		need("attack." + a.id + ".name")
		need("attack." + a.id + ".effect")
		need("attack." + a.id + ".real_name")
		need("symptom." + a.symptom)
		readings = append(append(readings, a.readings...), a.downReadings...)
		logs = append(logs, a.logs...)
	}
	for _, r := range readings {
		need("reading." + r)
	}
	for _, l := range logs {
		need("log." + l)
	}
}
