package rules

import "slices"

// Guide is the printed rulebook: what every player may read before a match.
// It leaves out the links, because only two roles may know them.
type Guide struct {
	TicksPerSecond int
	Districts      []GuideDistrict
	Attacks        []GuideAttack
	Tools          []GuideTool
}

// GuideDistrict says how many thousandths of a person leave each tick.
type GuideDistrict struct {
	ID       string
	LossDown int
	LossSlow int
}

// GuideAttack describes a Breaker card and the clues it leaves.
type GuideAttack struct {
	ID             string
	Cost           int
	OnLink         bool
	CutsLink       bool
	HidesReadings  bool
	State          State
	StateWithOther State // while the district has another fault
	Duration       int   // ticks, or zero until fixed
	DownTicks      int
	CycleTicks     int // zero if it does not repeat
	FixedBy        []string
	Symptom        string
	Readings       []string
	Logs           []string
}

// GuideTool describes a Keeper tool.
type GuideTool struct {
	ID   string
	Cost int
}

// Guide returns a copy, so nobody can change the rules through it.
func (c Config) Guide() Guide {
	g := Guide{TicksPerSecond: c.ticksPerSecond}
	for _, d := range c.districts {
		g.Districts = append(g.Districts, GuideDistrict{ID: d.id, LossDown: d.lossDown, LossSlow: d.lossSlow})
	}
	for _, t := range c.tools {
		g.Tools = append(g.Tools, GuideTool{ID: t.id, Cost: t.cost})
	}
	for _, a := range c.attacks {
		out := GuideAttack{
			ID: a.id, Cost: a.cost, OnLink: a.onLink, CutsLink: a.cutsLink, HidesReadings: a.hidesReadings,
			State: a.state, StateWithOther: a.stateWithOther,
			Duration: a.duration, DownTicks: a.downTicks, CycleTicks: a.cycleTicks,
			Symptom: a.symptom, Readings: slices.Clone(a.readings), Logs: slices.Clone(a.logs),
		}
		for _, t := range a.fixedBy {
			out.FixedBy = append(out.FixedBy, c.tools[t].id)
		}
		g.Attacks = append(g.Attacks, out)
	}
	return g
}
