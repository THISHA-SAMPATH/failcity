package room

import (
	"google.golang.org/protobuf/reflect/protoreflect"

	pb "failcity/server/internal/failcityv1"
	"failcity/server/internal/rules"
)

// shownResults is how many uses of tools the Fixer's screen needs.
const shownResults = 10

// num converts a count from the rules. None is ever negative or large.
func num(n int) uint32 { return uint32(max(n, 0)) } //nolint:gosec // See above.

func ptr[T any](v T) *T { return &v }

// toView writes a role's view as a message. The rules have already left out
// what the role may not know. Fields are still filled in role by role, so a
// slip on one side alone gives nothing away.
func toView(v rules.RoleView) *pb.View {
	out := &pb.View{
		Tick:      ptr(num(v.Tick)),
		EndTick:   ptr(num(v.Tick + v.TicksLeft)),
		People:    ptr(num(v.People)),
		Energy:    ptr(num(v.Energy)),
		Outcome:   ptr(string(v.Outcome)),
		Districts: &pb.Districts{},
	}
	for _, d := range v.Districts {
		out.Districts.Items = append(out.Districts.Items, &pb.District{Id: d.ID, State: states[d.State]})
	}
	switch v.Role {
	case rules.Watcher:
		out.Symptoms = symptoms(v)
		out.Readings = &pb.Readings{}
		for _, r := range v.Readings {
			out.Readings.Items = append(out.Readings.Items, &pb.Reading{District: r.District, Codes: r.Codes})
		}
	case rules.Detective:
		out.Symptoms = symptoms(v)
		out.Links = links(v)
		out.Logs = &pb.Logs{}
		for _, l := range v.Logs {
			// Times are sent as the tick they end at, so that they do not
			// change ten times a second.
			out.Logs.Items = append(out.Logs.Items, &pb.OpenLog{District: l.District, Codes: l.Codes, OpenUntil: num(v.Tick + l.TicksLeft)})
		}
	case rules.Fixer:
		out.Tools = &pb.Tools{}
		for _, t := range v.Tools {
			tool := &pb.Tool{Id: t.ID, Cost: num(t.Cost)}
			if t.LockedTicks > 0 {
				tool.LockedUntil = num(v.Tick + t.LockedTicks)
			}
			out.Tools.Items = append(out.Tools.Items, tool)
		}
		out.Results = &pb.Results{}
		for _, r := range v.Results[max(len(v.Results)-shownResults, 0):] {
			out.Results.Items = append(out.Results.Items, &pb.ToolResult{Tick: num(r.Tick), Tool: r.Tool, District: r.District, Result: string(r.Result)})
		}
	case rules.Planner:
		out.Hand, out.Attacks = hand(v), attacks(v)
		out.Links = links(v)
	case rules.Trickster:
		out.Hand, out.Attacks = hand(v), attacks(v)
		out.FakesLeft = ptr(num(v.FakesLeft))
	case rules.Timer:
		out.Hand, out.Attacks = hand(v), attacks(v)
		if v.KeeperEnergy != nil {
			out.KeeperEnergy = ptr(num(*v.KeeperEnergy))
		}
	}
	return out
}

var states = map[rules.State]pb.State{
	rules.Working: pb.State_STATE_WORKING,
	rules.Slow:    pb.State_STATE_SLOW,
	rules.Down:    pb.State_STATE_DOWN,
}

func symptoms(v rules.RoleView) *pb.Symptoms {
	out := &pb.Symptoms{}
	for _, s := range v.Symptoms {
		out.Items = append(out.Items, &pb.Symptom{District: s.District, Code: s.Code})
	}
	return out
}

func links(v rules.RoleView) *pb.Links {
	out := &pb.Links{}
	for _, l := range v.Links {
		out.Items = append(out.Items, &pb.Link{District: l.District, Need: l.Need})
	}
	return out
}

func hand(v rules.RoleView) *pb.Hand {
	out := &pb.Hand{}
	for _, c := range v.Hand {
		out.Items = append(out.Items, &pb.Card{Id: c.ID, Cost: num(c.Cost)})
	}
	for _, t := range v.NextCardTicks {
		out.NextCardTicks = append(out.NextCardTicks, num(v.Tick+t))
	}
	return out
}

func attacks(v rules.RoleView) *pb.Attacks {
	out := &pb.Attacks{}
	for _, a := range v.Attacks {
		out.Items = append(out.Items, &pb.Attack{Id: a.Attack, District: a.District, Need: a.Need})
	}
	return out
}

// changed returns the fields of now that differ from old, or nil if none do.
func changed(old, now *pb.View) *pb.View {
	if old == nil || now == nil {
		return now
	}
	out := &pb.View{}
	o, n, to := old.ProtoReflect(), now.ProtoReflect(), out.ProtoReflect()
	some := false
	n.Range(func(f protoreflect.FieldDescriptor, v protoreflect.Value) bool {
		if !o.Has(f) || !o.Get(f).Equal(v) {
			to.Set(f, v)
			some = true
		}
		return true
	})
	if !some {
		return nil
	}
	return out
}

func rulebook(g rules.Guide, levels []string) *pb.Rulebook {
	out := &pb.Rulebook{TicksPerSecond: num(g.TicksPerSecond), BotLevels: levels}
	for _, d := range g.Districts {
		out.Districts = append(out.Districts, d.ID)
	}
	for _, a := range g.Attacks {
		out.Attacks = append(out.Attacks, &pb.RulebookAttack{
			Id: a.ID, Cost: num(a.Cost), OnLink: a.OnLink, FixedBy: a.FixedBy,
			Symptom: a.Symptom, Readings: a.Readings, Logs: a.Logs,
		})
	}
	for _, t := range g.Tools {
		out.Tools = append(out.Tools, &pb.RulebookTool{Id: t.ID, Cost: num(t.Cost)})
	}
	return out
}
