package room

import (
	"reflect"
	"testing"

	"failcity/server/internal/rules"
)

// The player test is judged by these numbers.
func TestTally(t *testing.T) {
	t.Parallel()
	c := newTally()
	c.add([]rules.Event{
		{Kind: rules.AttackPlayed, Tick: 100, Item: "slow-leak", District: "water"},
		{Kind: rules.AttackPlayed, Tick: 150, Item: "slow-leak", District: "metro"},
	})
	c.add([]rules.Event{
		{Kind: rules.ToolUsed, Tick: 200, Item: "reroute", District: "water", Result: rules.WrongTool},
		{Kind: rules.ToolUsed, Tick: 250, Item: "restart", District: "water", Result: rules.Fixed},
		{Kind: rules.FaultFixed, Tick: 300, Item: "slow-leak", District: "water"},
		{Kind: rules.FaultFixed, Tick: 450, Item: "slow-leak", District: "metro"},
	})
	if c.repairs != 2 || c.repairTicks != 200+300 {
		t.Errorf("%d repairs took %d ticks, want 2 in 500", c.repairs, c.repairTicks)
	}
	if c.tools != 2 || c.wrong != 1 {
		t.Errorf("%d of %d tools were wrong, want 1 of 2", c.wrong, c.tools)
	}
}

func TestTallyIsKept(t *testing.T) {
	t.Parallel()
	want := newTally()
	want.add([]rules.Event{
		{Tick: 5, Kind: rules.AttackPlayed, Item: "fog", District: "metro"},
		{Tick: 7, Kind: rules.AttackPlayed, Item: "slow-road", District: "metro", Need: "power"},
		{Tick: 9, Kind: rules.ToolUsed, Result: rules.WrongTool},
		{Tick: 12, Kind: rules.FaultFixed, Item: "fog", District: "metro"},
	})
	if got := tallyFromLog(want.toLog()); !reflect.DeepEqual(got, want) {
		t.Errorf("%+v became %+v", want, got)
	}
}
