package bots

import (
	"slices"

	"failcity/server/internal/rules"
)

// breaker plays any of the three Breaker seats.
type breaker struct {
	mind
	nextAt int
	saveTo int // energy to wait for before the next ordinary play
	strike *strike
	quiet  int // no new strike is called before this tick
}

// strike is a planned hit on one district.
type strike struct {
	district string
	at       int
}

const (
	strikeEnergy = 7 // enough for two ordinary cards
	weakKeepers  = 2 // energy that buys only a cheap tool
)

func newBreaker(m mind, now int) *breaker {
	b := &breaker{mind: m}
	b.nextAt = now + b.dice.span(m.level.Think)
	b.saveTo = b.saving()
	return b
}

func (b *breaker) saving() int { return 3 + b.dice.below(4) }

func (b *breaker) look(v rules.RoleView, heard []Call) ([]rules.Command, []Call) {
	for _, h := range heard {
		if h.Kind == Strike && b.dice.chance(b.level.Team) {
			b.strike = &strike{district: h.District, at: v.Tick + b.dice.span(b.level.Act)}
		}
	}
	if b.strike != nil {
		if v.Tick < b.strike.at {
			return nil, nil
		}
		target := b.strike.district
		b.strike = nil
		return b.play(v, target), nil
	}
	if v.Tick < b.nextAt {
		return nil, nil
	}
	b.nextAt = v.Tick + b.dice.span(b.level.Think)

	if v.Tick >= b.quiet && v.Energy >= strikeEnergy && b.dice.chance(b.level.Team) {
		if c, ok := b.plan(v); ok {
			b.quiet = v.Tick + 2*b.level.Think.Max
			return nil, []Call{c}
		}
	}
	if b.role == rules.Trickster && v.FakesLeft > 0 && b.dice.chance(b.level.Team/4+5) {
		if cmds := b.fake(v); cmds != nil {
			return cmds, nil
		}
	}
	if v.Energy < b.saveTo {
		return nil, nil
	}
	return b.play(v, ""), nil
}

// plan starts a joint strike. The Planner knows two linked districts, and the
// Timer knows when the Keepers cannot answer.
func (b *breaker) plan(v rules.RoleView) (Call, bool) {
	switch {
	case b.role == rules.Planner && len(v.Links) > 0:
		l := v.Links[b.dice.below(len(v.Links))]
		// Hit the other end at about the time the team will.
		at := v.Tick + (b.level.Talk.Min+b.level.Talk.Max+b.level.Act.Min+b.level.Act.Max)/2
		b.strike = &strike{district: l.District, at: at}
		return Call{Kind: Strike, District: l.Need}, true
	case b.role == rules.Timer && v.KeeperEnergy != nil && *v.KeeperEnergy <= weakKeepers:
		var worst rules.GuideDistrict
		for _, d := range b.guide.Districts {
			if stateIn(v, d.ID) == rules.Working && d.LossDown > worst.LossDown {
				worst = d
			}
		}
		if worst.ID == "" {
			return Call{}, false
		}
		b.strike = &strike{district: worst.ID, at: v.Tick + b.dice.span(b.level.Act)}
		return Call{Kind: Strike, District: worst.ID}, true
	}
	return Call{}, false
}

type option struct {
	cmd  rules.Command
	harm int
}

// play uses the best card it can pay for, or any card when it does not aim.
// With a target it plays only there.
func (b *breaker) play(v rules.RoleView, target string) []rules.Command {
	options := b.options(v, target)
	if len(options) == 0 {
		return nil
	}
	pick := options[b.dice.below(len(options))]
	if b.dice.chance(b.level.Aim) {
		for _, o := range options {
			if o.harm > pick.harm {
				pick = o
			}
		}
	}
	b.saveTo = b.saving()
	return []rules.Command{pick.cmd}
}

func (b *breaker) options(v rules.RoleView, target string) []option {
	var out []option
	add := func(a rules.GuideAttack, district, need string) {
		active := slices.ContainsFunc(v.Attacks, func(x rules.ActiveAttack) bool {
			return x.Attack == a.ID && x.District == district && x.Need == need
		})
		if active || (target != "" && target != district) {
			return
		}
		out = append(out, option{
			cmd:  rules.Command{Kind: rules.PlayCard, Item: a.ID, District: district, Need: need},
			harm: b.harm(v, a, district),
		})
	}
	for _, card := range v.Hand {
		if card.Cost > v.Energy {
			continue
		}
		a := b.attack(card.ID)
		if a.OnLink {
			for _, l := range v.Links {
				add(a, l.District, l.Need)
			}
			continue
		}
		for _, d := range b.guide.Districts {
			add(a, d.ID, "")
		}
	}
	return out
}

// harm is a rough guess at the people lost for each point of energy.
func (b *breaker) harm(v rules.RoleView, a rules.GuideAttack, district string) int {
	d := b.district(district)
	broken := slices.ContainsFunc(v.Attacks, func(x rules.ActiveAttack) bool {
		return x.District == district && !b.attack(x.Attack).HidesReadings
	})
	state := a.State
	if broken {
		state = a.StateWithOther
	}
	h := loss(d, state)
	switch {
	case a.HidesReadings:
		// Fog only helps where there is something to hide.
		h = d.LossSlow / 10
		if broken {
			h = d.LossSlow
		}
		return h * 100 / a.Cost
	case a.CutsLink:
		h = d.LossDown / 2 // it has to outlast the buffer first
	case a.CycleTicks > 0:
		h = h * a.DownTicks / a.CycleTicks
	case a.Duration > 0:
		h /= 2 // it may end by itself
	}
	// A district that is already losing people cannot lose them twice, but a
	// second fault still has to be repaired.
	h = max(h-loss(d, stateIn(v, district)), h/10)
	return h * 100 / a.Cost
}

// fake shows a frightening symptom on a district where nothing is wrong.
func (b *breaker) fake(v rules.RoleView) []rules.Command {
	var calm []string
	for _, d := range v.Districts {
		if d.State == rules.Working {
			calm = append(calm, d.ID)
		}
	}
	var scary []string
	for _, a := range b.guide.Attacks {
		if a.State != rules.Working {
			scary = append(scary, a.ID)
		}
	}
	if len(calm) == 0 || len(scary) == 0 {
		return nil
	}
	return []rules.Command{{
		Kind:     rules.FakeSymptom,
		Item:     scary[b.dice.below(len(scary))],
		District: calm[b.dice.below(len(calm))],
	}}
}
