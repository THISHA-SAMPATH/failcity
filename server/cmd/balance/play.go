package main

import (
	"slices"
	"sync"
	"sync/atomic"

	"failcity/server/internal/bots"
	"failcity/server/internal/rules"
)

// earlySeconds is when a match should still be open.
const earlySeconds = 120

// record is what the report needs to remember about one match.
type record struct {
	keepersWin  bool
	ticks       int
	early       int // people left at earlySeconds
	people      int // people left at the end
	cards       []int
	tools       []int
	wrong       int
	repairs     int
	repairTicks int
}

// setting is one row of the report: a bot level and an energy speed.
type setting struct {
	level  bots.Level
	energy string
	recs   []record
}

type results struct {
	in       input
	matches  int
	seed     uint64
	settings []setting
}

func measure(in input, matches, workers int, seed uint64) results {
	r := results{in: in, matches: matches, seed: seed}
	for _, energy := range []string{"normal", "beginner"} {
		cfg := in.cfg
		cfg.Beginner = energy == "beginner"
		for _, l := range in.levels {
			r.settings = append(r.settings, setting{level: l, energy: energy, recs: playAll(cfg, in.guide, l, matches, workers, seed)})
		}
	}
	return r
}

// playAll writes each match to its own place, so the number of workers cannot
// change the result.
func playAll(cfg rules.Config, guide rules.Guide, l bots.Level, matches, workers int, seed uint64) []record {
	recs := make([]record, matches)
	var next atomic.Int64
	var wg sync.WaitGroup
	for range workers {
		wg.Go(func() {
			for {
				i := int(next.Add(1)) - 1
				if i >= matches {
					return
				}
				recs[i] = playOne(cfg, guide, l, seed+uint64(i)) //nolint:gosec // i is never negative.
			}
		})
	}
	wg.Wait()
	return recs
}

func playOne(cfg rules.Config, guide rules.Guide, l bots.Level, seed uint64) record {
	m := rules.New(seed, cfg)
	table := bots.NewTable(seed, guide, l, l)
	tl := newTally(guide)
	for tick := 1; ; tick++ {
		events := m.Step(tick, table.Next(tick, m.View))
		for _, e := range events {
			tl.add(e)
		}
		over := len(events) > 0 && events[len(events)-1].Kind == rules.MatchEnded
		if tick == earlySeconds*guide.TicksPerSecond || (over && tl.rec.early == 0) {
			tl.rec.early = m.View(rules.Watcher).People
		}
		if over {
			tl.rec.people = m.View(rules.Watcher).People
			return tl.rec
		}
	}
}

// tally turns the server's own record of a match into numbers.
type tally struct {
	guide rules.Guide
	open  []rules.Event // attacks that are still active
	rec   record
}

func newTally(g rules.Guide) *tally {
	return &tally{guide: g, rec: record{cards: make([]int, len(g.Attacks)), tools: make([]int, len(g.Tools))}}
}

func (t *tally) add(e rules.Event) {
	t.rec.ticks = e.Tick
	switch e.Kind {
	case rules.AttackPlayed:
		t.rec.cards[slices.IndexFunc(t.guide.Attacks, func(a rules.GuideAttack) bool { return a.ID == e.Item })]++
		t.open = append(t.open, e)
	case rules.FaultFixed, rules.FaultExpired:
		i := slices.IndexFunc(t.open, func(o rules.Event) bool {
			return o.Item == e.Item && o.District == e.District && o.Need == e.Need
		})
		if e.Kind == rules.FaultFixed {
			t.rec.repairs++
			t.rec.repairTicks += e.Tick - t.open[i].Tick
		}
		t.open = slices.Delete(t.open, i, i+1)
	case rules.ToolUsed:
		t.rec.tools[slices.IndexFunc(t.guide.Tools, func(g rules.GuideTool) bool { return g.ID == e.Item })]++
		if e.Result == rules.WrongTool {
			t.rec.wrong++
		}
	case rules.MatchEnded:
		t.rec.keepersWin = e.Outcome == rules.KeepersWin
	}
}
