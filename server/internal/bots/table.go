package bots

import (
	"slices"

	"failcity/server/internal/rules"
)

// glanceTicks is how often a bot looks at its screen.
const glanceTicks = 5

// CallKind is one of the fixed things a player can say. There is no free text.
type CallKind string

// The quick calls.
const (
	UseTool    CallKind = "use-tool"
	LookAt     CallKind = "look-at"
	FalseAlarm CallKind = "false-alarm"
	DidntHelp  CallKind = "didnt-help"
	Strike     CallKind = "strike"
)

// Call is something a player tells their own team.
type Call struct {
	From     rules.Role
	Kind     CallKind
	District string
	Tool     string
}

// player is the thinking part of a bot. It is given its own view and nothing
// else about the match.
type player interface {
	look(v rules.RoleView, heard []Call) ([]rules.Command, []Call)
}

type mail struct {
	at   int
	call Call
}

type seat struct {
	role   rules.Role
	player player // nil while a person has the seat
	level  Level
	voice  dice
	inbox  []mail
	turns  uint64 // how many bots have sat here before
}

// Table holds the six seats. A bot plays each one that no person has taken.
type Table struct {
	seed  uint64
	guide rules.Guide
	seats []*seat
}

// NewTable starts with a bot in every seat. The same seed always plays the same way.
func NewTable(seed uint64, guide rules.Guide, keepers, breakers Level) *Table {
	t := &Table{seed: seed, guide: guide}
	for role := rules.Watcher; role <= rules.Timer; role++ {
		level := breakers
		if keeper(role) {
			level = keepers
		}
		p := newPlayer(newMind(role, guide, level, seed), rules.RoleView{})
		t.seats = append(t.seats, &seat{role: role, player: p, level: level, voice: newDice(^seed, role)})
	}
	return t
}

// newPlayer makes a bot that starts with the view now. What happened before is
// not news to react to.
func newPlayer(m mind, now rules.RoleView) player {
	switch {
	case m.role == rules.Fixer:
		return &fixer{mind: m, results: len(now.Results)}
	case keeper(m.role):
		return &caller{mind: m}
	}
	return newBreaker(m, now.Tick)
}

// Leave takes the bot out of a seat, for a person.
func (t *Table) Leave(role rules.Role) { t.seat(role).player = nil }

// Return puts a new bot in a seat that a person had. now is the seat's view.
func (t *Table) Return(role rules.Role, now rules.RoleView) {
	s := t.seat(role)
	s.turns++
	// A new seed, or it would throw the same dice as the bot before it.
	s.player = newPlayer(newMind(role, t.guide, s.level, t.seed+s.turns), now)
}

func (t *Table) seat(role rules.Role) *seat { return t.seats[role-rules.Watcher] }

// Say passes on a person's call. It arrives at once, because the person has
// already taken the time to say it.
func (t *Table) Say(from rules.Role, c Call, now int) { t.deliver(from, c, now) }

// Heard takes out the calls that have reached a person's seat.
func (t *Table) Heard(role rules.Role, now int) []Call { return t.seat(role).hear(now) }

// Mail is a call that has not reached a seat yet.
type Mail struct {
	To   rules.Role
	At   int
	Call Call
}

// Mail returns all calls that are still on their way.
func (t *Table) Mail() []Mail {
	var out []Mail
	for _, s := range t.seats {
		for _, m := range s.inbox {
			out = append(out, Mail{To: s.role, At: m.at, Call: m.call})
		}
	}
	return out
}

// SetMail puts calls from another table on their way again.
func (t *Table) SetMail(all []Mail) {
	for _, m := range all {
		if m.To >= rules.Watcher && m.To <= rules.Timer {
			s := t.seat(m.To)
			s.inbox = append(s.inbox, mail{at: m.At, call: m.Call})
		}
	}
}

func keeper(r rules.Role) bool { return r >= rules.Watcher && r <= rules.Fixer }

// Next returns the commands for the coming tick. view must return what the
// given role may see now.
func (t *Table) Next(tick int, view func(rules.Role) rules.RoleView) []rules.Command {
	var out []rules.Command
	for i, s := range t.seats {
		if s.player == nil {
			continue
		}
		// Seats take turns, so they do not all act on the same tick.
		if tick%glanceTicks != i%glanceTicks {
			continue
		}
		v := view(s.role)
		cmds, calls := s.player.look(v, s.hear(v.Tick))
		for _, c := range cmds {
			c.Role = s.role
			out = append(out, c)
		}
		for _, c := range calls {
			t.send(s.role, c, v.Tick)
		}
	}
	return out
}

// send tells the rest of the speaker's team, after the time it takes to say.
func (t *Table) send(from rules.Role, c Call, now int) {
	s := t.seat(from)
	t.deliver(from, c, now+s.voice.span(s.level.Talk))
}

func (t *Table) deliver(from rules.Role, c Call, at int) {
	c.From = from
	for _, s := range t.seats {
		if s.role != from && keeper(s.role) == keeper(from) {
			s.inbox = append(s.inbox, mail{at: at, call: c})
		}
	}
}

// hear takes out the calls that have arrived.
func (s *seat) hear(now int) []Call {
	var out []Call
	s.inbox = slices.DeleteFunc(s.inbox, func(m mail) bool {
		if m.at > now {
			return false
		}
		out = append(out, m.call)
		return true
	})
	return out
}

// dice is SplitMix64, written out so that a seed keeps giving the same match
// after a Go upgrade.
type dice struct{ state uint64 }

func newDice(seed uint64, role rules.Role) dice {
	d := dice{state: seed}
	// Mixing first keeps neighbouring seeds and roles from playing alike.
	d.state = d.next() + uint64(role)*0xd1342543de82ef95
	return d
}

func (d *dice) next() uint64 {
	d.state += 0x9e3779b97f4a7c15
	z := d.state
	z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9
	z = (z ^ (z >> 27)) * 0x94d049bb133111eb
	return z ^ (z >> 31)
}

// below returns a number from 0 to n-1. n is always small and above zero.
func (d *dice) below(n int) int {
	return int(d.next() >> 33 % uint64(n)) //nolint:gosec // 31 bits always fit.
}

func (d *dice) span(s Span) int { return s.Min + d.below(s.Max-s.Min+1) }

func (d *dice) chance(percent int) bool { return d.below(100) < percent }

// mind is what every bot has: a role, a level and the printed rulebook.
type mind struct {
	role  rules.Role
	guide rules.Guide
	level Level
	dice  dice
}

func newMind(role rules.Role, guide rules.Guide, level Level, seed uint64) mind {
	return mind{role: role, guide: guide, level: level, dice: newDice(seed, role)}
}

func (m *mind) district(id string) rules.GuideDistrict {
	for _, d := range m.guide.Districts {
		if d.ID == id {
			return d
		}
	}
	return rules.GuideDistrict{}
}

func (m *mind) attack(id string) rules.GuideAttack {
	for _, a := range m.guide.Attacks {
		if a.ID == id {
			return a
		}
	}
	return rules.GuideAttack{}
}

func (m *mind) toolCost(id string) int {
	for _, t := range m.guide.Tools {
		if t.ID == id {
			return t.Cost
		}
	}
	return 0
}

func loss(d rules.GuideDistrict, s rules.State) int {
	switch s {
	case rules.Down:
		return d.LossDown
	case rules.Slow:
		return d.LossSlow
	default:
		return 0
	}
}

func stateIn(v rules.RoleView, district string) rules.State {
	for _, d := range v.Districts {
		if d.ID == district {
			return d.State
		}
	}
	return rules.Working
}
