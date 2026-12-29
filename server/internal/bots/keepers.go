package bots

import (
	"slices"

	"failcity/server/internal/rules"
)

// caller is the Watcher or the Detective. It handles one worry at a time:
// notice it, name a cause, tell the Fixer.
type caller struct {
	mind
	worries []worry
	focus   *rules.SymptomView
	readyAt int
}

type worry struct {
	symptom rules.SymptomView
	waitTo  int
	tried   []string // tools that did not help
	asked   bool     // has asked for the logs
}

// patience is how long to wait for the team before raising a worry again.
func (c *caller) patience() int { return c.level.Notice.Max + c.level.Talk.Max + c.level.Act.Max }

func (c *caller) look(v rules.RoleView, heard []Call) ([]rules.Command, []Call) {
	c.update(v, heard)
	if c.focus == nil {
		if i := c.worst(v); i >= 0 {
			s := c.worries[i].symptom
			c.focus, c.readyAt = &s, v.Tick+c.dice.span(c.level.Notice)
		}
		return nil, nil
	}
	if v.Tick < c.readyAt {
		return nil, nil
	}
	i := c.find(*c.focus)
	c.focus = nil
	w := &c.worries[i]
	w.waitTo = v.Tick + c.patience()
	call := c.think(v, w)
	call.District = w.symptom.District
	return nil, []Call{call}
}

func (c *caller) find(s rules.SymptomView) int {
	return slices.IndexFunc(c.worries, func(w worry) bool { return w.symptom == s })
}

func (c *caller) update(v rules.RoleView, heard []Call) {
	c.worries = slices.DeleteFunc(c.worries, func(w worry) bool { return !slices.Contains(v.Symptoms, w.symptom) })
	for _, s := range v.Symptoms {
		if c.find(s) < 0 {
			c.worries = append(c.worries, worry{symptom: s})
		}
	}
	for _, h := range heard {
		for i := range c.worries {
			w := &c.worries[i]
			if w.symptom.District != h.District {
				continue
			}
			switch h.Kind {
			case UseTool:
				// A teammate has it in hand. Two calls would waste energy.
				w.waitTo = max(w.waitTo, v.Tick+c.patience())
				if c.focus != nil && *c.focus == w.symptom {
					c.focus = nil
				}
			case DidntHelp:
				w.tried = append(w.tried, h.Tool)
				w.waitTo = v.Tick
			}
		}
	}
	if c.focus != nil && c.find(*c.focus) < 0 {
		c.focus = nil
	}
}

// worst picks the open worry that costs the most people, or -1.
func (c *caller) worst(v rules.RoleView) int {
	best, most := -1, -1
	for i, w := range c.worries {
		if _, open := logs(v, w.symptom.District); v.Tick < w.waitTo && (!w.asked || !open) {
			continue
		}
		if l := loss(c.district(w.symptom.District), stateIn(v, w.symptom.District)); l > most {
			best, most = i, l
		}
	}
	return best
}

func (c *caller) think(v rules.RoleView, w *worry) Call {
	named := c.bySymptom(w.symptom.Code)
	codes, readable := c.clues(v, w.symptom.District)
	expected := c.leaves(named)
	knows := c.dice.chance(c.level.Recognise)

	if readable && len(expected) > 0 && (len(codes) == 0 || (knows && !within(expected, codes))) {
		// Citizens complain, but nothing is unusual: somebody is lying.
		w.waitTo = v.Tick + 2*c.patience()
		return Call{Kind: FalseAlarm}
	}
	if c.dice.chance(c.level.Mistake) {
		return Call{Kind: UseTool, Tool: c.guide.Tools[c.dice.below(len(c.guide.Tools))].ID}
	}
	if !knows && readable {
		named = c.byClues(codes, w.tried)
	}
	if knows || readable {
		if tool := c.cheapest(named, w.tried); tool != "" {
			w.asked = false
			return Call{Kind: UseTool, Tool: tool}
		}
	}
	w.asked, w.tried = true, nil
	return Call{Kind: LookAt}
}

// clues returns what this role can see about a district. readable is false when
// it can see nothing at all, because of Fog or closed logs.
func (c *caller) clues(v rules.RoleView, district string) (codes []string, readable bool) {
	if c.role == rules.Detective {
		return logs(v, district)
	}
	for _, r := range v.Readings {
		if r.District != district {
			continue
		}
		for _, a := range c.guide.Attacks {
			if a.HidesReadings && slices.Equal(a.Readings, r.Codes) {
				return nil, false
			}
		}
		return r.Codes, true
	}
	return nil, false
}

func logs(v rules.RoleView, district string) (codes []string, open bool) {
	for _, l := range v.Logs {
		if l.District == district {
			return l.Codes, true
		}
	}
	return nil, false
}

// leaves lists the clues an attack leaves for this role.
func (c *caller) leaves(a rules.GuideAttack) []string {
	if c.role == rules.Detective {
		return a.Logs
	}
	return a.Readings
}

func (c *caller) bySymptom(code string) rules.GuideAttack {
	for _, a := range c.guide.Attacks {
		if a.Symptom == code {
			return a
		}
	}
	return rules.GuideAttack{}
}

// byClues names the attack that explains the most clues, and guesses between
// equals.
func (c *caller) byClues(codes, tried []string) rules.GuideAttack {
	var best []rules.GuideAttack
	most := 1
	for _, a := range c.guide.Attacks {
		left := c.leaves(a)
		if len(left) < most || !within(left, codes) || c.cheapest(a, tried) == "" {
			continue
		}
		if len(left) > most {
			best, most = nil, len(left)
		}
		best = append(best, a)
	}
	if best == nil {
		return rules.GuideAttack{}
	}
	return best[c.dice.below(len(best))]
}

func (c *caller) cheapest(a rules.GuideAttack, tried []string) string {
	best := ""
	for _, t := range a.FixedBy {
		if !slices.Contains(tried, t) && (best == "" || c.toolCost(t) < c.toolCost(best)) {
			best = t
		}
	}
	return best
}

func within(part, whole []string) bool {
	return !slices.ContainsFunc(part, func(s string) bool { return !slices.Contains(whole, s) })
}

// fixer uses the tools its team calls for. It cannot see symptoms, so without
// a call it does nothing.
type fixer struct {
	mind
	jobs    []job
	done    []job
	results int
}

type job struct {
	tool     string
	district string
	readyAt  int
	called   int
}

func (f *fixer) look(v rules.RoleView, heard []Call) ([]rules.Command, []Call) {
	var calls []Call
	for _, r := range v.Results[f.results:] {
		if r.Result == rules.WrongTool {
			calls = append(calls, Call{Kind: DidntHelp, District: r.District, Tool: r.Tool})
		}
	}
	f.results = len(v.Results)

	const staleSeconds, repeatSeconds = 40, 8
	tps := f.guide.TicksPerSecond
	f.done = slices.DeleteFunc(f.done, func(j job) bool { return v.Tick-j.called > repeatSeconds*tps })
	f.listen(v, heard)
	f.jobs = slices.DeleteFunc(f.jobs, func(j job) bool { return v.Tick-j.called > staleSeconds*tps })

	best := -1
	for i, j := range f.jobs {
		if v.Tick < j.readyAt || f.toolCost(j.tool) > v.Energy || locked(v, j.tool) {
			continue
		}
		if best < 0 || f.urgency(v, j) > f.urgency(v, f.jobs[best]) {
			best = i
		}
	}
	if best < 0 {
		return nil, calls
	}
	j := f.jobs[best]
	f.jobs = slices.Delete(f.jobs, best, best+1)
	j.called = v.Tick
	f.done = append(f.done, j)
	for i := range f.jobs {
		// One pair of hands: the next tap takes time too.
		f.jobs[i].readyAt = max(f.jobs[i].readyAt, v.Tick+f.level.Act.Min)
	}
	return []rules.Command{{Kind: rules.UseTool, Item: j.tool, District: j.district}}, calls
}

func (f *fixer) listen(v rules.RoleView, heard []Call) {
	for _, h := range heard {
		tool := h.Tool
		switch h.Kind {
		case FalseAlarm:
			f.jobs = slices.DeleteFunc(f.jobs, func(j job) bool { return j.district == h.District })
			continue
		case LookAt:
			tool = f.lookTool()
		case UseTool:
		default:
			continue
		}
		same := func(j job) bool { return j.tool == tool && j.district == h.District }
		if tool == "" || slices.ContainsFunc(f.jobs, same) || slices.ContainsFunc(f.done, same) {
			continue
		}
		f.jobs = append(f.jobs, job{tool: tool, district: h.District, readyAt: v.Tick + f.dice.span(f.level.Act), called: v.Tick})
	}
}

// lookTool is the tool that lifts Fog, which is also the one that opens logs.
func (f *fixer) lookTool() string {
	for _, a := range f.guide.Attacks {
		if a.HidesReadings {
			return a.FixedBy[0]
		}
	}
	return ""
}

func (f *fixer) urgency(v rules.RoleView, j job) int {
	return loss(f.district(j.district), stateIn(v, j.district))
}

func locked(v rules.RoleView, tool string) bool {
	return slices.ContainsFunc(v.Tools, func(t rules.ToolView) bool { return t.ID == tool && t.LockedTicks > 0 })
}
