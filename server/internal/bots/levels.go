// Package bots plays the empty seats. A bot sees only its own role's view and
// what its teammates call out, exactly like a person in that seat.
package bots

import (
	"bytes"
	"errors"
	"fmt"
	"slices"

	"go.yaml.in/yaml/v3"

	"failcity/server/internal/rules"
)

// Span is a shortest and a longest time, in ticks.
type Span struct{ Min, Max int }

// Level says how fast and how well a bot plays.
type Level struct {
	ID        string
	Notice    Span
	Talk      Span
	Act       Span
	Think     Span
	Recognise int // these four are percentages
	Mistake   int
	Aim       int
	Team      int
}

type levelEntry struct {
	ID        string `yaml:"id"`
	Notice    []int  `yaml:"notice_seconds"`
	Talk      []int  `yaml:"talk_seconds"`
	Act       []int  `yaml:"act_seconds"`
	Think     []int  `yaml:"think_seconds"`
	Recognise int    `yaml:"recognise_percent"`
	Mistake   int    `yaml:"mistake_percent"`
	Aim       int    `yaml:"aim_percent"`
	Team      int    `yaml:"team_percent"`
}

// maxSeconds is longer than any sensible pause.
const maxSeconds = 600

// Load reads and checks the bot settings.
func Load(data []byte, guide rules.Guide) ([]Level, error) {
	var f struct {
		Levels []levelEntry `yaml:"levels"`
	}
	dec := yaml.NewDecoder(bytes.NewReader(data))
	dec.KnownFields(true)
	if err := dec.Decode(&f); err != nil {
		return nil, fmt.Errorf("read bots: %w", err)
	}
	if len(f.Levels) == 0 {
		return nil, errors.New("read bots: there are no levels")
	}

	var errs []error
	var out []Level
	for _, e := range f.Levels {
		span := func(name string, s []int) Span {
			if len(s) != 2 || s[0] < 1 || s[1] < s[0] || s[1] > maxSeconds {
				errs = append(errs, fmt.Errorf("%s: %s must be two times from 1 to %d, shortest first", e.ID, name, maxSeconds))
				return Span{}
			}
			return Span{Min: s[0] * guide.TicksPerSecond, Max: s[1] * guide.TicksPerSecond}
		}
		percent := func(name string, p int) int {
			if p < 0 || p > 100 {
				errs = append(errs, fmt.Errorf("%s: %s must be from 0 to 100, not %d", e.ID, name, p))
			}
			return p
		}
		if e.ID == "" || slices.ContainsFunc(out, func(l Level) bool { return l.ID == e.ID }) {
			errs = append(errs, fmt.Errorf("level %q is missing a name or listed twice", e.ID))
		}
		out = append(out, Level{
			ID:        e.ID,
			Notice:    span("notice_seconds", e.Notice),
			Talk:      span("talk_seconds", e.Talk),
			Act:       span("act_seconds", e.Act),
			Think:     span("think_seconds", e.Think),
			Recognise: percent("recognise_percent", e.Recognise),
			Mistake:   percent("mistake_percent", e.Mistake),
			Aim:       percent("aim_percent", e.Aim),
			Team:      percent("team_percent", e.Team),
		})
	}
	if len(errs) > 0 {
		return nil, fmt.Errorf("check bots: %w", errors.Join(errs...))
	}
	return out, nil
}
