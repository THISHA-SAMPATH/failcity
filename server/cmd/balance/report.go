package main

import (
	"bytes"
	"encoding/csv"
	"fmt"
	"math"
	"slices"
	"strconv"
)

// The targets from the plan, in percent.
const (
	fairLow  = 45
	fairHigh = 55
	cardMost = 60
)

// interval is the 95% Wilson interval, in percent. Unlike the simple one it
// stays sensible close to 0 and 100.
func interval(wins, n int) (low, high float64) {
	if n == 0 {
		return 0, 100
	}
	const z = 1.959963984540054
	count, p := float64(n), float64(wins)/float64(n)
	mid := p + z*z/(2*count)
	wide := z * math.Sqrt(p*(1-p)/count+z*z/(4*count*count))
	scale := 100 / (1 + z*z/count)
	return max(0, (mid-wide)*scale), min(100, (mid+wide)*scale)
}

func percent(part, whole int) float64 {
	if whole == 0 {
		return 0
	}
	return 100 * float64(part) / float64(whole)
}

func count(recs []record, keep func(record) bool) int {
	n := 0
	for _, r := range recs {
		if keep(r) {
			n++
		}
	}
	return n
}

func total(recs []record, value func(record) int) int {
	n := 0
	for _, r := range recs {
		n += value(r)
	}
	return n
}

// decidedEarly counts matches whose winner could be named after two minutes.
// Matches are grouped by the people left at that point. A group counts when
// one side won at least 95% of it.
func decidedEarly(recs []record) int {
	const band = 250
	type group struct{ n, keepers int }
	groups := map[int]*group{}
	for _, r := range recs {
		g := groups[r.early/band]
		if g == nil {
			g = &group{}
			groups[r.early/band] = g
		}
		g.n++
		if r.keepersWin {
			g.keepers++
		}
	}
	decided := 0
	for _, g := range groups {
		if 100*max(g.keepers, g.n-g.keepers) >= 95*g.n {
			decided += g.n
		}
	}
	return decided
}

// busyUse looks at the matches in which a card was played more often per
// minute than in the middle match, and counts how many of them were won. Use
// per minute matters, because a match that is lost early leaves less time to
// play anything.
func busyUse(recs []record, uses func(record) int, won func(record) bool) (busy, wins int) {
	const scale = 1_000_000
	rates := make([]int, len(recs))
	for i, r := range recs {
		rates[i] = uses(r) * scale / r.ticks
	}
	sorted := slices.Sorted(slices.Values(rates))
	middle := sorted[(len(sorted)-1)/2]
	for i, r := range recs {
		if rates[i] <= middle {
			continue
		}
		busy++
		if won(r) {
			wins++
		}
	}
	return busy, wins
}

func keepersWon(r record) bool  { return r.keepersWin }
func breakersWon(r record) bool { return !r.keepersWin }

// line is one row of the table. low and high are NaN where no interval applies.
type line struct {
	metric, item     string
	n                int
	value, low, high float64
}

func rate(metric, item string, wins, n int) line {
	low, high := interval(wins, n)
	return line{metric, item, n, percent(wins, n), low, high}
}

func plain(metric, item string, n int, value float64) line {
	return line{metric, item, n, value, math.NaN(), math.NaN()}
}

func (r results) lines(s setting) []line {
	n, tps := len(s.recs), float64(r.in.guide.TicksPerSecond)
	mean := func(value func(record) int) float64 { return float64(total(s.recs, value)) / float64(n) }
	lengths := make([]int, n)
	for i, rec := range s.recs {
		lengths[i] = rec.ticks
	}
	slices.Sort(lengths)
	repairs := total(s.recs, func(r record) int { return r.repairs })
	repair := 0.0
	if repairs > 0 {
		repair = float64(total(s.recs, func(r record) int { return r.repairTicks })) / float64(repairs) / tps
	}
	uses := total(s.recs, func(r record) int { return sum(r.tools) })

	out := []line{
		rate("keeper-win-percent", "", count(s.recs, keepersWon), n),
		plain("mean-length-seconds", "", n, mean(func(r record) int { return r.ticks })/tps),
		plain("shortest-tenth-seconds", "", n, float64(lengths[n/10])/tps),
		plain("mean-people-left", "", n, mean(func(r record) int { return r.people })),
		plain("mean-repair-seconds", "", repairs, repair),
		rate("wrong-tool-percent", "", total(s.recs, func(r record) int { return r.wrong }), uses),
		rate("decided-early-percent", "", decidedEarly(s.recs), n),
	}
	breakerWins := count(s.recs, breakersWon)
	for i, a := range r.in.guide.Attacks {
		used := func(r record) int { return r.cards[i] }
		busy, wins := busyUse(s.recs, used, breakersWon)
		out = append(out,
			plain("card-plays-per-match", a.ID, n, mean(used)),
			rate("card-in-breaker-wins-percent", a.ID, count(s.recs, func(r record) bool { return !r.keepersWin && r.cards[i] > 0 }), breakerWins),
			rate("card-busy-breaker-win-percent", a.ID, wins, busy))
	}
	for i, t := range r.in.guide.Tools {
		used := func(r record) int { return r.tools[i] }
		busy, wins := busyUse(s.recs, used, keepersWon)
		out = append(out,
			plain("tool-uses-per-match", t.ID, n, mean(used)),
			rate("tool-busy-keeper-win-percent", t.ID, wins, busy))
	}
	return out
}

func sum(values []int) int {
	n := 0
	for _, v := range values {
		n += v
	}
	return n
}

func (r results) csv() ([]byte, error) {
	var buf bytes.Buffer
	w := csv.NewWriter(&buf)
	rows := [][]string{{"bots", "energy", "metric", "item", "count", "value", "low95", "high95", "seed", "config"}}
	number := func(v float64) string {
		if math.IsNaN(v) {
			return ""
		}
		return strconv.FormatFloat(v, 'f', 2, 64)
	}
	for _, s := range r.settings {
		for _, l := range r.lines(s) {
			rows = append(rows, []string{
				s.level.ID, s.energy, l.metric, l.item, strconv.Itoa(l.n),
				number(l.value), number(l.low), number(l.high),
				strconv.FormatUint(r.seed, 10), r.in.hash,
			})
		}
	}
	if err := w.WriteAll(rows); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func (r results) markdown() []byte {
	var b bytes.Buffer
	p := func(format string, args ...any) { _, _ = fmt.Fprintf(&b, format, args...) }

	p("# Balance\n\n")
	p("Written by `cmd/balance`. Do not edit it by hand. To repeat it exactly, run this in `server/`:\n\n")
	p("```\ngo run ./cmd/balance -matches %d -seed %d\n```\n\n", r.matches, r.seed)
	p("- %d matches for each setting. Config `%s`.\n", r.matches, r.in.hash)
	p("- Both teams are bots of the same level. Their speeds in `rules/bots.yaml` are guesses, so this shows how the rules behave, not how people will do.\n")
	p("- Every number is also in `balance.csv`.\n\n")

	p("## Who wins\n\n")
	p("Target: Keepers win %d to %d%% with normal bots.\n\n", fairLow, fairHigh)
	p("| Bots | Energy | Keepers win | 95%% interval | On target | Mean length | Mean repair | Wrong tools | Decided by 2:00 |\n")
	p("|---|---|---|---|---|---|---|---|---|\n")
	for _, s := range r.settings {
		v := map[string]line{}
		for _, l := range r.lines(s) {
			if l.item == "" {
				v[l.metric] = l
			}
		}
		win := v["keeper-win-percent"]
		p("| %s | %s | %.1f%% | %.1f to %.1f%% | %s | %.0f s | %.1f s | %.1f%% | %.1f%% |\n",
			s.level.ID, s.energy, win.value, win.low, win.high, yes(win.value >= fairLow && win.value <= fairHigh),
			v["mean-length-seconds"].value, v["mean-repair-seconds"].value,
			v["wrong-tool-percent"].value, v["decided-early-percent"].value)
	}
	p("\n\"Decided by 2:00\" means that the people left at that moment already pointed to one winner at least 95%% of the time.\n")

	for _, s := range r.settings {
		if s.energy != "normal" {
			continue
		}
		p("\n## Cards, %s bots\n\n", s.level.ID)
		p("\"When busy\" is how often that team wins the matches in which the card is played more often per minute than usual. Target with normal bots: at most %d%% for a Breaker card.\n\n", cardMost)
		p("| Card | Plays per match | In Breaker wins | Breakers win when busy | On target |\n|---|---|---|---|---|\n")
		lines := r.lines(s)
		find := func(metric, item string) line {
			return lines[slices.IndexFunc(lines, func(l line) bool { return l.metric == metric && l.item == item })]
		}
		for _, a := range r.in.guide.Attacks {
			busy := find("card-busy-breaker-win-percent", a.ID)
			p("| %s | %.1f | %.0f%% | %.1f%% | %s |\n", a.ID, find("card-plays-per-match", a.ID).value,
				find("card-in-breaker-wins-percent", a.ID).value, busy.value, yes(busy.value <= cardMost))
		}
		p("\n| Tool | Uses per match | Keepers win when busy |\n|---|---|---|\n")
		for _, t := range r.in.guide.Tools {
			p("| %s | %.1f | %.1f%% |\n", t.ID, find("tool-uses-per-match", t.ID).value, find("tool-busy-keeper-win-percent", t.ID).value)
		}
	}
	return b.Bytes()
}

func yes(ok bool) string {
	if ok {
		return "yes"
	}
	return "no"
}
