// Package rules decides everything that happens in a match. It has no clock,
// network, file or outside random source: the same seed and the same commands
// always give the same match.
package rules

// Role is one of the six seats.
type Role uint8

// The zero Role is no seat at all, so a forgotten role can do nothing.
const (
	Watcher Role = iota + 1
	Detective
	Fixer
	Planner
	Trickster
	Timer
)

const roleSlots = int(Timer) + 1

var breakerRoles = []Role{Planner, Trickster, Timer}

func (r Role) String() string {
	switch r {
	case Watcher:
		return "watcher"
	case Detective:
		return "detective"
	case Fixer:
		return "fixer"
	case Planner:
		return "planner"
	case Trickster:
		return "trickster"
	case Timer:
		return "timer"
	}
	return "nobody"
}

func (r Role) breaker() bool { return r >= Planner && r <= Timer }
func (r Role) keeper() bool  { return r >= Watcher && r <= Fixer }

// Teams index the energy pair.
const (
	keepers = iota
	breakers
)

// State is how well a district works. A larger value is worse.
type State uint8

// The states a district can be in.
const (
	Working State = iota
	Slow
	Down
)

func (s State) String() string {
	switch s {
	case Slow:
		return "slow"
	case Down:
		return "down"
	default:
		return "working"
	}
}

// Kind says what a command asks for.
type Kind uint8

// The commands a player can send.
const (
	PlayCard Kind = iota + 1
	UseTool
	FakeSymptom
)

// Command is one request from one player. Every text field is only compared
// with known ids.
type Command struct {
	Role     Role
	Kind     Kind
	Item     string // attack or tool id
	District string
	Need     string // the other end, for cards that target a link
}

// Reason says why a command was refused. Each one depends only on facts the
// player can already see.
type Reason string

// The reasons a command can be refused.
const (
	WrongTick       Reason = "wrong-tick"
	MatchOver       Reason = "match-over"
	NotYourRole     Reason = "not-your-role"
	NotInHand       Reason = "not-in-hand"
	UnknownItem     Reason = "unknown-item"
	UnknownTarget   Reason = "unknown-target"
	NotEnoughEnergy Reason = "not-enough-energy"
	ToolLocked      Reason = "tool-locked"
	AlreadyActive   Reason = "already-active"
	FakeUsed        Reason = "fake-used"
)

// Result says what a tool did.
type Result string

// The results the Fixer can see. LogsOpened never says that Fog was cleared.
const (
	Fixed            Result = "fixed"
	Repairing        Result = "repairing"
	AlreadyRepairing Result = "already-repairing"
	WrongTool        Result = "wrong-tool"
	LogsOpened       Result = "logs-opened"
)

// Outcome says who has won.
type Outcome string

// The possible outcomes.
const (
	Undecided   Outcome = "undecided"
	KeepersWin  Outcome = "keepers-win"
	BreakersWin Outcome = "breakers-win"
)

// EventKind says what an Event records.
type EventKind string

// The things that are recorded.
const (
	AttackPlayed   EventKind = "attack-played"
	ChainMade      EventKind = "chain-made"
	FakeShown      EventKind = "fake-shown"
	FakeEnded      EventKind = "fake-ended"
	ToolUsed       EventKind = "tool-used"
	FaultFixed     EventKind = "fault-fixed"
	FaultExpired   EventKind = "fault-expired"
	StateChanged   EventKind = "state-changed"
	CardDealt      EventKind = "card-dealt"
	CommandRefused EventKind = "command-refused"
	MatchEnded     EventKind = "match-ended"
)

// Event is one line of the full server record. It holds secrets, so it must
// never be sent to a player. Players learn what happened only through View.
type Event struct {
	Tick     int
	Kind     EventKind
	Role     Role
	Item     string
	District string
	Need     string
	State    State
	Reason   Reason
	Result   Result
	Outcome  Outcome
}
