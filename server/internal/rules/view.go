package rules

import "slices"

// RoleView is everything one player may know. Fields a role may not see stay
// empty. Add a field only together with the roles that may see it.
type RoleView struct {
	// For everyone.
	Role      Role
	Tick      int
	TicksLeft int
	People    int
	Energy    int // their own team's
	Districts []DistrictView
	Outcome   Outcome
	Refused   []Refusal // their own, from the last tick

	// For Keepers, by role.
	Symptoms []SymptomView
	Readings []ReadingView
	Logs     []LogView
	Tools    []ToolView
	Results  []ToolResult

	// The map of links, for the Detective and the Planner.
	Links []Link

	// For Breakers, by role.
	Hand          []CardView
	NextCardTicks []int
	Attacks       []ActiveAttack
	KeeperEnergy  *int
	FakesLeft     int
}

// DistrictView is a district's state. For Keepers it includes a fake.
type DistrictView struct {
	ID    string
	State State
}

// Refusal answers one of the player's own commands. Command counts only that
// player's commands within the tick, so it says nothing about anyone else.
type Refusal struct {
	Command int
	Reason  Reason
}

// SymptomView is something citizens notice. It never says whether it is real.
type SymptomView struct {
	District string
	Code     string
}

// ReadingView lists what is unusual in a district's numbers.
type ReadingView struct {
	District string
	Codes    []string
}

// LogView is an open log. No codes means the log is clean.
type LogView struct {
	District  string
	Codes     []string
	TicksLeft int
}

// ToolView is one of the Fixer's tools.
type ToolView struct {
	ID          string
	Cost        int
	LockedTicks int
}

// ToolResult is what one use of a tool did.
type ToolResult struct {
	Tick     int
	Tool     string
	District string
	Result   Result
}

// Link says that District needs Need.
type Link struct {
	District string
	Need     string
}

// CardView is a card in the player's own hand.
type CardView struct {
	ID   string
	Cost int
}

// ActiveAttack is a real fault. Need is filled in only for the Planner.
type ActiveAttack struct {
	Attack   string
	District string
	Need     string
}

// View returns what one role may know. Each role copies in only its own facts,
// so anything new stays hidden until someone adds it here on purpose.
func (m *Match) View(role Role) RoleView {
	if !role.keeper() && !role.breaker() {
		return RoleView{}
	}
	team := keepers
	if role.breaker() {
		team = breakers
	}
	v := RoleView{
		Role:      role,
		Tick:      m.s.Tick,
		TicksLeft: m.cfg.matchTicks - m.s.Tick,
		People:    m.s.People / thousand,
		Energy:    m.s.Energy[team],
		Outcome:   m.s.Outcome,
		Refused:   slices.Clone(m.s.Refused[role]),
	}
	v.Districts = make([]DistrictView, 0, len(m.cfg.districts))
	for d, dist := range m.cfg.districts {
		s := m.s.Districts[d]
		if role.keeper() {
			s = max(s, m.ownState(d, true))
		}
		v.Districts = append(v.Districts, DistrictView{ID: dist.id, State: s})
	}

	switch role {
	case Watcher:
		v.Symptoms = m.symptoms()
		v.Readings = m.readings()
	case Detective:
		v.Symptoms = m.symptoms()
		v.Logs = m.logs()
		v.Links = m.links()
	case Fixer:
		v.Tools = m.toolbox()
		v.Results = slices.Clone(m.s.Results)
	case Planner:
		m.addHand(&v)
		v.Attacks = m.activeAttacks(true)
		v.Links = m.links()
	case Trickster:
		m.addHand(&v)
		v.Attacks = m.activeAttacks(false)
		v.FakesLeft = m.cfg.fakeUses - m.s.FakesUsed
	case Timer:
		m.addHand(&v)
		v.Attacks = m.activeAttacks(false)
		energy := m.s.Energy[keepers]
		v.KeeperEnergy = &energy
	}
	return v
}

// symptoms are sorted, because the order they began in is a clue that only the
// Breakers have.
func (m *Match) symptoms() []SymptomView {
	var out []SymptomView
	for d, dist := range m.cfg.districts {
		var codes []string
		for _, f := range m.s.Faults {
			if f.District == d {
				codes = append(codes, m.cfg.attacks[f.Attack].symptom)
			}
		}
		for _, f := range m.s.Fakes {
			if f.District == d {
				codes = append(codes, m.cfg.attacks[f.Attack].symptom)
			}
		}
		for _, code := range tidy(codes) {
			out = append(out, SymptomView{District: dist.id, Code: code})
		}
	}
	return out
}

func (m *Match) readings() []ReadingView {
	out := make([]ReadingView, 0, len(m.cfg.districts))
	for d, dist := range m.cfg.districts {
		var codes, hidden []string
		if m.s.NeighbourDown[d] {
			codes = append(codes, m.cfg.neighbourReadings...)
		}
		for _, f := range m.s.Faults {
			if f.District != d {
				continue
			}
			a := m.cfg.attacks[f.Attack]
			if a.hidesReadings {
				hidden = append(hidden, a.readings...)
				continue
			}
			codes = append(codes, a.readings...)
			if a.stateAt(m.s.Tick-f.Start, false) == Down {
				codes = append(codes, a.downReadings...)
			}
		}
		if hidden != nil {
			codes = hidden
		}
		out = append(out, ReadingView{District: dist.id, Codes: tidy(codes)})
	}
	return out
}

func (m *Match) logs() []LogView {
	var out []LogView
	for d, dist := range m.cfg.districts {
		left := m.s.LogsUntil[d] - m.s.Tick
		if left <= 0 {
			continue
		}
		var codes []string
		if m.s.NeighbourDown[d] {
			codes = append(codes, m.cfg.neighbourLogs...)
		}
		for _, f := range m.s.Faults {
			if f.District == d {
				codes = append(codes, m.cfg.attacks[f.Attack].logs...)
			}
		}
		out = append(out, LogView{District: dist.id, Codes: tidy(codes), TicksLeft: left})
	}
	return out
}

func (m *Match) links() []Link {
	count := 0
	for _, d := range m.cfg.districts {
		count += len(d.needs)
	}
	out := make([]Link, 0, count)
	for _, d := range m.cfg.districts {
		for _, n := range d.needs {
			out = append(out, Link{District: d.id, Need: m.cfg.districts[n].id})
		}
	}
	return out
}

func (m *Match) toolbox() []ToolView {
	out := make([]ToolView, 0, len(m.cfg.tools))
	for i, t := range m.cfg.tools {
		out = append(out, ToolView{ID: t.id, Cost: t.cost, LockedTicks: max(m.s.LockedUntil[i]-m.s.Tick, 0)})
	}
	return out
}

func (m *Match) addHand(v *RoleView) {
	v.Hand = make([]CardView, 0, m.cfg.handSize)
	for _, s := range m.s.Hands[v.Role] {
		if s.Card == none {
			v.NextCardTicks = append(v.NextCardTicks, s.ReadyAt-m.s.Tick)
			continue
		}
		a := m.cfg.attacks[s.Card]
		v.Hand = append(v.Hand, CardView{ID: a.id, Cost: a.cost})
	}
}

func (m *Match) activeAttacks(withLinks bool) []ActiveAttack {
	out := make([]ActiveAttack, 0, len(m.s.Faults))
	for _, f := range m.s.Faults {
		a := ActiveAttack{Attack: m.cfg.attacks[f.Attack].id, District: m.cfg.districts[f.District].id}
		if withLinks && f.Need != none {
			a.Need = m.cfg.districts[f.Need].id
		}
		out = append(out, a)
	}
	return out
}

func tidy(codes []string) []string {
	slices.Sort(codes)
	return slices.Compact(codes)
}
