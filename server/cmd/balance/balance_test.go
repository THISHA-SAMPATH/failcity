package main

import (
	"bytes"
	"math"
	"strings"
	"testing"

	"failcity/server/internal/rules"
)

const (
	cardsPath = "../../../rules/cards.yaml"
	botsPath  = "../../../rules/bots.yaml"
)

func report(t *testing.T, matches, workers int, seed uint64) (csv, md []byte) {
	t.Helper()
	in, err := loadInput(cardsPath, botsPath)
	if err != nil {
		t.Fatal(err)
	}
	r := measure(in, matches, workers, seed)
	csv, err = r.csv()
	if err != nil {
		t.Fatal(err)
	}
	return csv, r.markdown()
}

func TestReportIsTheSameForAnyNumberOfWorkers(t *testing.T) {
	csv1, md1 := report(t, 15, 1, 1)
	csv2, md2 := report(t, 15, 7, 1)
	if !bytes.Equal(csv1, csv2) || !bytes.Equal(md1, md2) {
		t.Fatal("one worker and seven workers wrote different reports")
	}
	if csv3, _ := report(t, 15, 7, 1000); bytes.Equal(csv1, csv3) {
		t.Fatal("another seed gave the same report")
	}
}

func TestReportCoversEverything(t *testing.T) {
	csv, _ := report(t, 10, 4, 1)
	lines := strings.Split(strings.TrimSpace(string(csv)), "\n")
	for _, want := range []string{
		"easy,normal", "normal,normal", "hard,normal", "easy,beginner", "normal,beginner", "hard,beginner",
		"keeper-win-percent", "pull-the-plug", "fog", "look-closer", "renew-badge",
	} {
		if !strings.Contains(string(csv), want) {
			t.Errorf("the table has no %q", want)
		}
	}
	for _, l := range lines {
		if strings.Count(l, ",") != strings.Count(lines[0], ",") {
			t.Errorf("uneven row: %s", l)
		}
	}
}

func TestInterval(t *testing.T) {
	// Published values for the Wilson interval.
	for _, c := range []struct {
		wins, n   int
		low, high float64
	}{{5, 10, 23.66, 76.34}, {0, 10, 0, 27.75}, {10, 10, 72.25, 100}, {0, 0, 0, 100}} {
		low, high := interval(c.wins, c.n)
		if math.Abs(low-c.low) > 0.01 || math.Abs(high-c.high) > 0.01 {
			t.Errorf("%d of %d: %.2f to %.2f, want %.2f to %.2f", c.wins, c.n, low, high, c.low, c.high)
		}
	}
}

func TestDecidedEarly(t *testing.T) {
	var recs []record
	// Far ahead at two minutes always wins. In the middle it is a coin toss.
	for i := range 100 {
		recs = append(recs,
			record{ticks: 6000, early: 9900, keepersWin: true},
			record{ticks: 6000, early: 8100, keepersWin: i%2 == 0})
	}
	if got := decidedEarly(recs); got != 100 {
		t.Fatalf("%d matches were decided early, want 100", got)
	}
}

func TestBusyUse(t *testing.T) {
	// The card is played at two speeds. Breakers win only when it is fast.
	var recs []record
	for i := range 10 {
		recs = append(recs, record{ticks: 6000, cards: []int{4 + i%2*4}, keepersWin: i%2 == 0})
	}
	busy, wins := busyUse(recs, func(r record) int { return r.cards[0] }, func(r record) bool { return !r.keepersWin })
	if busy != 5 || wins != 5 {
		t.Fatalf("busy %d, wins %d, want 5 and 5", busy, wins)
	}
}

func TestRecordCountsRepairs(t *testing.T) {
	in, err := loadInput(cardsPath, botsPath)
	if err != nil {
		t.Fatal(err)
	}
	tl := newTally(in.guide)
	tl.add(rules.Event{Tick: 10, Kind: rules.AttackPlayed, Item: "echo", District: "water"})
	tl.add(rules.Event{Tick: 20, Kind: rules.AttackPlayed, Item: "fog", District: "water"})
	tl.add(rules.Event{Tick: 60, Kind: rules.FaultFixed, Item: "echo", District: "water"})
	tl.add(rules.Event{Tick: 220, Kind: rules.FaultExpired, Item: "fog", District: "water"})
	tl.add(rules.Event{Tick: 60, Kind: rules.ToolUsed, Item: "restart", Result: rules.WrongTool})
	r := tl.rec
	if r.repairs != 1 || r.repairTicks != 50 || r.wrong != 1 {
		t.Fatalf("repairs %d, ticks %d, wrong %d", r.repairs, r.repairTicks, r.wrong)
	}
}
