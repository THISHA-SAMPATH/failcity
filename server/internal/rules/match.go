package rules

import (
	"crypto/sha256"
	"fmt"
	"slices"
)

// none marks an empty hand slot, or a fault with no link.
const none = -1

// Match is one game. It is not safe for use by several goroutines at once.
type Match struct {
	cfg Config
	s   state
	// before is scratch space for updateDistricts.
	before []State
}

// state is everything that changes during a match. StateHash prints it, so it
// must hold no maps or pointers: their text is not the same every time.
type state struct {
	Random         uint64
	Tick           int
	Outcome        Outcome
	People         int // thousandths
	Energy         [2]int
	EnergyProgress [2]int
	Hands          [roleSlots][]slot
	Faults         []fault // oldest first
	LastFault      int     // id of the newest fault
	Recent         []play
	Fakes          []faked
	FakesUsed      int
	Districts      []State
	NeighbourDown  []bool
	Missing        [][]int // ticks each need has been missing, by district
	LockedUntil    []int   // by tool
	LogsUntil      []int   // by district
	Results        []ToolResult
	Refused        [roleSlots][]Refusal
	Sent           [roleSlots]int // commands from each role this tick
}

// slot is one place in a hand.
type slot struct {
	Card    int
	ReadyAt int
	// Always is the card that must return to this place, or none.
	Always int
}

type fault struct {
	ID       int
	Attack   int
	District int
	Need     int
	Start    int
	End      int // zero means until fixed
	RepairAt int // zero means no repair is under way
	Chained  bool
}

// play remembers a card for the chain window, even if it is fixed first.
type play struct {
	Fault    int
	District int
	Tick     int
	Chained  bool
}

type faked struct {
	Attack   int
	District int
	Start    int
	End      int
}

// New starts a match. cfg must come from Load.
func New(seed uint64, cfg Config) *Match {
	n := len(cfg.districts)
	m := &Match{cfg: cfg, before: make([]State, n)}
	m.s = state{
		Random:        seed,
		Outcome:       Undecided,
		People:        cfg.startPeople,
		Energy:        [2]int{cfg.energyStart, cfg.energyStart},
		Districts:     make([]State, n),
		NeighbourDown: make([]bool, n),
		Missing:       make([][]int, n),
		LockedUntil:   make([]int, len(cfg.tools)),
		LogsUntil:     make([]int, n),
	}
	for i, d := range cfg.districts {
		m.s.Missing[i] = make([]int, len(d.needs))
	}
	for _, r := range breakerRoles {
		hand := make([]slot, cfg.handSize)
		held := cfg.heldBy(r)
		for i := range hand {
			hand[i] = slot{Card: none, Always: none}
			if i < len(held) {
				hand[i] = slot{Card: held[i], Always: held[i]}
			}
		}
		m.s.Hands[r] = hand
		for i := range hand {
			if hand[i].Card == none {
				hand[i].Card = m.draw(r)
			}
		}
	}
	return m
}

// StateHash identifies the whole state. It covers secrets, so it stays on the
// server.
func (m *Match) StateHash() [sha256.Size]byte {
	return sha256.Sum256(fmt.Appendf(nil, "%v %+v", m.cfg.Beginner, m.s))
}

// random is SplitMix64. It is written out here because the sequence must stay
// the same across Go versions, or saved matches could not be replayed.
func (m *Match) random() uint64 {
	m.s.Random += 0x9e3779b97f4a7c15
	z := m.s.Random
	z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9
	z = (z ^ (z >> 27)) * 0x94d049bb133111eb
	return z ^ (z >> 31)
}

// draw picks a card the role does not already hold.
func (m *Match) draw(r Role) int {
	pool := slices.DeleteFunc(m.cfg.poolFor(r), func(card int) bool {
		return slices.ContainsFunc(m.s.Hands[r], func(s slot) bool { return s.Card == card })
	})
	// With so few cards, the bias from the remainder is far too small to matter.
	return pool[m.random()%uint64(len(pool))]
}

// Step runs one tick and returns the full server record of it. The tick must
// follow the last one, and a finished match accepts nothing more.
func (m *Match) Step(tick int, cmds []Command) []Event {
	if reason := m.closed(tick); reason != "" {
		events := make([]Event, 0, len(cmds))
		for _, c := range cmds {
			events = append(events, refusedEvent(tick, c, reason))
		}
		return events
	}
	m.s.Tick = tick
	for r := range m.s.Refused {
		m.s.Refused[r] = nil
		m.s.Sent[r] = 0
	}

	events := m.runTimers(nil)
	for _, c := range cmds {
		var reason Reason
		if reason, events = m.apply(c, events); reason != "" {
			events = append(events, refusedEvent(tick, c, reason))
		}
		if c.Role.keeper() || c.Role.breaker() {
			if reason != "" {
				m.s.Refused[c.Role] = append(m.s.Refused[c.Role], Refusal{Command: m.s.Sent[c.Role], Reason: reason})
			}
			m.s.Sent[c.Role]++
		}
	}
	events = m.updateDistricts(events)
	m.movePeople()
	return m.decide(events)
}

func (m *Match) closed(tick int) Reason {
	switch {
	case m.s.Outcome != Undecided:
		return MatchOver
	case tick != m.s.Tick+1:
		return WrongTick
	}
	return ""
}

func refusedEvent(tick int, c Command, reason Reason) Event {
	return Event{Tick: tick, Kind: CommandRefused, Role: c.Role, Item: c.Item, District: c.District, Need: c.Need, Reason: reason}
}

// runTimers does everything that is due before players act.
func (m *Match) runTimers(events []Event) []Event {
	now := m.s.Tick
	perPoint := m.cfg.energyTicks
	if m.cfg.Beginner {
		perPoint = m.cfg.beginnerTicks
	}
	for team := range m.s.Energy {
		if m.s.Energy[team] >= m.cfg.energyMax {
			continue
		}
		m.s.EnergyProgress[team]++
		if m.s.EnergyProgress[team] == perPoint {
			m.s.Energy[team]++
			m.s.EnergyProgress[team] = 0
		}
	}

	for i := 0; i < len(m.s.Faults); {
		f := m.s.Faults[i]
		switch {
		case f.RepairAt > 0 && now >= f.RepairAt:
			events = m.removeFault(i, FaultFixed, events)
		case f.End > 0 && now >= f.End:
			events = m.removeFault(i, FaultExpired, events)
		default:
			i++
		}
	}
	m.s.Fakes = slices.DeleteFunc(m.s.Fakes, func(f faked) bool {
		if now < f.End {
			return false
		}
		events = append(events, Event{Tick: now, Kind: FakeEnded, Item: m.cfg.attacks[f.Attack].id, District: m.cfg.districts[f.District].id})
		return true
	})
	m.s.Recent = slices.DeleteFunc(m.s.Recent, func(p play) bool { return now-p.Tick > m.cfg.chainWindow })

	for _, r := range breakerRoles {
		hand := m.s.Hands[r]
		for i := range hand {
			if hand[i].Card != none || now < hand[i].ReadyAt {
				continue
			}
			if hand[i].Always != none {
				hand[i].Card = hand[i].Always
			} else {
				// Drawn only now, so no future card is ever stored.
				hand[i].Card = m.draw(r)
			}
			events = append(events, Event{Tick: now, Kind: CardDealt, Role: r, Item: m.cfg.attacks[hand[i].Card].id})
		}
	}
	return events
}

func (m *Match) removeFault(i int, kind EventKind, events []Event) []Event {
	events = append(events, m.faultEvent(kind, m.s.Faults[i]))
	m.s.Faults = slices.Delete(m.s.Faults, i, i+1)
	return events
}

func (m *Match) faultEvent(kind EventKind, f fault) Event {
	e := Event{Tick: m.s.Tick, Kind: kind, Item: m.cfg.attacks[f.Attack].id, District: m.cfg.districts[f.District].id}
	if f.Need != none {
		e.Need = m.cfg.districts[f.Need].id
	}
	return e
}

// apply runs one command. A refused command changes nothing.
func (m *Match) apply(c Command, events []Event) (Reason, []Event) {
	switch {
	case c.Kind == PlayCard && c.Role.breaker():
		return m.playCard(c, events)
	case c.Kind == UseTool && c.Role == Fixer:
		return m.useTool(c, events)
	case c.Kind == FakeSymptom && c.Role == Trickster:
		return m.fakeSymptom(c, events)
	}
	return NotYourRole, events
}

func (m *Match) playCard(c Command, events []Event) (Reason, []Event) {
	// The hand comes first, so a player without a link card cannot use the
	// answer to find out which links exist.
	place := slices.IndexFunc(m.s.Hands[c.Role], func(s slot) bool {
		return s.Card != none && m.cfg.attacks[s.Card].id == c.Item
	})
	if place < 0 {
		return NotInHand, events
	}
	card := m.s.Hands[c.Role][place].Card
	a := m.cfg.attacks[card]

	d, need := m.cfg.districtIndex(c.District), none
	if d < 0 {
		return UnknownTarget, events
	}
	if a.onLink {
		need = m.cfg.districtIndex(c.Need)
		if need < 0 || m.cfg.needIndex(d, need) < 0 {
			return UnknownTarget, events
		}
	} else if c.Need != "" {
		return UnknownTarget, events
	}
	if slices.ContainsFunc(m.s.Faults, func(f fault) bool {
		return f.Attack == card && f.District == d && f.Need == need
	}) {
		return AlreadyActive, events
	}
	if m.s.Energy[breakers] < a.cost {
		return NotEnoughEnergy, events
	}

	m.s.Energy[breakers] -= a.cost
	hand := m.s.Hands[c.Role]
	hand[place].Card, hand[place].ReadyAt = none, m.s.Tick+m.cfg.refillTicks

	m.s.LastFault++
	f := fault{ID: m.s.LastFault, Attack: card, District: d, Need: need, Start: m.s.Tick}
	if a.duration > 0 {
		f.End = f.Start + a.duration
	}
	m.s.Faults = append(m.s.Faults, f)
	e := m.faultEvent(AttackPlayed, f)
	e.Role = c.Role
	events = append(events, e)
	return "", m.chain(f, events)
}

// chain links the new fault with the oldest recent play on a linked district.
func (m *Match) chain(f fault, events []Event) []Event {
	p := play{Fault: f.ID, District: f.District, Tick: m.s.Tick}
	for i, old := range m.s.Recent {
		if old.Chained || !m.cfg.linked(old.District, f.District) {
			continue
		}
		m.s.Recent[i].Chained, p.Chained = true, true
		for j := range m.s.Faults {
			g := &m.s.Faults[j]
			if g.ID != old.Fault && g.ID != f.ID {
				continue
			}
			g.Chained = true
			if g.End > 0 {
				g.End += m.cfg.chainExtra
			}
			events = append(events, m.faultEvent(ChainMade, *g))
		}
		break
	}
	m.s.Recent = append(m.s.Recent, p)
	return events
}

func (m *Match) useTool(c Command, events []Event) (Reason, []Event) {
	t := m.cfg.toolIndex(c.Item)
	if t < 0 {
		return UnknownItem, events
	}
	d := m.cfg.districtIndex(c.District)
	if d < 0 || c.Need != "" {
		return UnknownTarget, events
	}
	if m.s.Tick < m.s.LockedUntil[t] {
		return ToolLocked, events
	}
	card := m.cfg.tools[t]
	if m.s.Energy[keepers] < card.cost {
		return NotEnoughEnergy, events
	}
	m.s.Energy[keepers] -= card.cost

	result, fixed := m.repair(t, d)
	if card.opensLogs {
		m.s.LogsUntil[d] = m.s.Tick + m.cfg.logTicks
		result = LogsOpened
	}
	if result == WrongTool {
		m.s.LockedUntil[t] = m.s.Tick + m.cfg.lockTicks
	}
	r := ToolResult{Tick: m.s.Tick, Tool: card.id, District: c.District, Result: result}
	m.s.Results = append(m.s.Results, r)
	events = append(events, Event{Tick: m.s.Tick, Kind: ToolUsed, Role: c.Role, Item: card.id, District: c.District, Result: result})
	if fixed != none {
		events = m.removeFault(fixed, FaultFixed, events)
	}
	return "", events
}

// repair works on the oldest fault that the tool fits. It returns the place of
// a fault that is gone at once, or none.
func (m *Match) repair(tool, d int) (Result, int) {
	result := WrongTool
	for i := range m.s.Faults {
		f := &m.s.Faults[i]
		a := m.cfg.attacks[f.Attack]
		if f.District != d || !slices.Contains(a.fixedBy, tool) {
			continue
		}
		if f.RepairAt > 0 {
			// Not refused: a free refusal would tell the Fixer the tool fits.
			result = AlreadyRepairing
			continue
		}
		if f.Chained && a.duration == 0 {
			f.RepairAt = m.s.Tick + m.cfg.chainExtra
			return Repairing, none
		}
		return Fixed, i
	}
	return result, none
}

func (m *Match) fakeSymptom(c Command, events []Event) (Reason, []Event) {
	a := m.cfg.attackIndex(c.Item)
	if a < 0 {
		return UnknownItem, events
	}
	d := m.cfg.districtIndex(c.District)
	if d < 0 || c.Need != "" {
		return UnknownTarget, events
	}
	if m.s.FakesUsed >= m.cfg.fakeUses {
		return FakeUsed, events
	}
	m.s.FakesUsed++
	m.s.Fakes = append(m.s.Fakes, faked{Attack: a, District: d, Start: m.s.Tick, End: m.s.Tick + m.cfg.fakeTicks})
	return "", append(events, Event{Tick: m.s.Tick, Kind: FakeShown, Role: c.Role, Item: c.Item, District: c.District})
}

// updateDistricts works out every state from the states one tick ago, so
// failures and recoveries move one link at a time.
func (m *Match) updateDistricts(events []Event) []Event {
	copy(m.before, m.s.Districts)
	for d := range m.cfg.districts {
		m.s.NeighbourDown[d] = false
		for i, need := range m.cfg.districts[d].needs {
			if m.before[need] != Down && !m.cut(d, need) {
				m.s.Missing[d][i] = 0
				continue
			}
			m.s.Missing[d][i]++
			if m.s.Missing[d][i] > m.cfg.districts[d].buffer {
				m.s.NeighbourDown[d] = true
			}
		}
		now := m.ownState(d, false)
		if m.s.NeighbourDown[d] {
			now = Down
		}
		if now != m.before[d] {
			events = append(events, Event{Tick: m.s.Tick, Kind: StateChanged, District: m.cfg.districts[d].id, State: now})
		}
		m.s.Districts[d] = now
	}
	return events
}

func (m *Match) cut(d, need int) bool {
	for _, f := range m.s.Faults {
		if f.District == d && f.Need == need && m.cfg.attacks[f.Attack].cutsLink {
			return true
		}
	}
	return false
}

// ownState is the worst state caused by faults on the district itself. With
// fakes, each fake is treated as if it were the real attack.
func (m *Match) ownState(d int, withFakes bool) State {
	harmful := 0
	for _, f := range m.s.Faults {
		if f.District == d && !m.cfg.attacks[f.Attack].harmless() {
			harmful++
		}
	}
	if withFakes {
		for _, f := range m.s.Fakes {
			if m.showsFake(f, d) && !m.cfg.attacks[f.Attack].harmless() {
				harmful++
			}
		}
	}

	worst := Working
	for _, f := range m.s.Faults {
		if f.District == d {
			worst = max(worst, m.cfg.attacks[f.Attack].stateAt(m.s.Tick-f.Start, harmful > 1))
		}
	}
	if !withFakes {
		return worst
	}
	for _, f := range m.s.Fakes {
		if !m.showsFake(f, d) {
			continue
		}
		a, age := m.cfg.attacks[f.Attack], m.s.Tick-f.Start
		worst = max(worst, a.stateAt(age, harmful > 1))
		// A real cut would take effect once the buffer is empty.
		if a.cutsLink && len(m.cfg.districts[d].needs) > 0 && age >= m.cfg.districts[d].buffer {
			worst = Down
		}
	}
	return worst
}

// showsFake is false when the same attack is really there, because two of the
// same attack cannot be active on one target.
func (m *Match) showsFake(fk faked, d int) bool {
	return fk.District == d && !slices.ContainsFunc(m.s.Faults, func(f fault) bool {
		return f.District == d && f.Attack == fk.Attack
	})
}

func (a attackCard) stateAt(age int, otherFault bool) State {
	if a.cycleTicks > 0 && age%a.cycleTicks >= a.downTicks {
		return Working
	}
	if otherFault {
		return a.stateWithOther
	}
	return a.state
}

func (m *Match) movePeople() {
	loss, allWork := 0, true
	for d, s := range m.s.Districts {
		switch s {
		case Down:
			loss += m.cfg.districts[d].lossDown
		case Slow:
			loss += m.cfg.districts[d].lossSlow
		default:
			continue
		}
		allWork = false
	}
	if allWork {
		m.s.People = min(m.s.People+m.cfg.recovery, m.cfg.startPeople)
		return
	}
	m.s.People = max(m.s.People-loss, 0)
}

func (m *Match) decide(events []Event) []Event {
	switch {
	case m.s.People < m.cfg.winBelow:
		m.s.Outcome = BreakersWin
	case m.s.Tick >= m.cfg.matchTicks:
		m.s.Outcome = KeepersWin
	default:
		return events
	}
	return append(events, Event{Tick: m.s.Tick, Kind: MatchEnded, Outcome: m.s.Outcome})
}
