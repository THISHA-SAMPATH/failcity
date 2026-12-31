package room

import (
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"slices"
	"time"

	"google.golang.org/protobuf/proto"

	"failcity/server/internal/bots"
	pb "failcity/server/internal/failcityv1"
	logpb "failcity/server/internal/logv1"
	"failcity/server/internal/rules"
)

const (
	// A snapshot this often keeps the way back short.
	snapshotSeconds = 10
	// Nobody at a bot's seat needs to hear what was said longer ago.
	staleSeconds = 1
)

// keep saves the whole room. If that fails, the room closes and it returns
// false.
func (r *room) keep() bool {
	s, err := r.snapshot()
	if err == nil {
		err = r.append(&logpb.Record{Body: &logpb.Record_Snapshot{Snapshot: s}}, true)
	}
	return r.saved(err)
}

// saved closes the room if something could not be saved, because the players
// must not see it.
func (r *room) saved(err error) bool {
	switch {
	case errors.Is(err, ErrTaken):
		r.letGo() // the room lives on, but not here
	case errors.Is(err, ErrAway) && r.hub.log.Lasts():
		// Whoever reaches the log first goes on from there, maybe we.
		slog.Warn("a room has to pause", "err", err)
		r.letGo()
	case err != nil:
		slog.Error("cannot save the room", "err", err)
		r.close(ServerTrouble)
	}
	return err == nil
}

func (r *room) append(rec *logpb.Record, whole bool) error {
	data, err := proto.Marshal(rec)
	if err != nil {
		return err
	}
	at, err := r.hub.log.Append(r.code, r.at, data, whole)
	if err != nil {
		return err
	}
	r.at, r.savedTick = at, r.tick
	return nil
}

func (r *room) snapshot() (*logpb.Snapshot, error) {
	s := &logpb.Snapshot{Phase: r.phase, Beginner: r.beginner, BotLevel: r.level, Owner: r.hub.name(), Number: r.number,
		Storm: r.storm, StormReport: r.report}
	if r.report != nil {
		s.StruckAtUnixMs = r.struckAt.UnixMilli()
	}
	for _, p := range r.players {
		q := &logpb.Player{Nickname: p.name, TokenHash: p.token[:], Role: roleToWire(p.role), HighestId: p.highest, Calls: p.box.heard(), Away: p.away}
		for _, id := range slices.Sorted(maps.Keys(p.answered)) {
			q.Answers = append(q.Answers, &pb.Answer{Id: id, Reason: p.answered[id]})
		}
		if a := p.about; a != nil {
			q.About = &logpb.About{Match: a.match, Role: roleToWire(a.role), Won: a.won}
		}
		s.Players = append(s.Players, q)
	}
	if r.match == nil {
		return s, nil
	}
	state, err := r.match.Save()
	if err != nil {
		return nil, err
	}
	s.Match = &logpb.Match{Id: r.id, Seed: r.seed, Cards: r.hub.cards, Tick: num(r.tick), State: state, Tally: r.tally.toLog()}
	for _, m := range r.table.Mail() {
		s.Match.Mail = append(s.Match.Mail, &logpb.Mail{To: roleToWire(m.To), At: num(m.At), Call: callToLog(m.Call, 0)})
	}
	return s, nil
}

// stepToLog returns the record of one tick.
func stepToLog(tick int, people []queued, cmds []rules.Command, spoken []said, events []rules.Event) *logpb.Record {
	s := &logpb.Step{Tick: num(tick)}
	for i, c := range cmds {
		l := &logpb.Command{Role: roleToWire(c.Role), Kind: uint32(c.Kind), Item: c.Item, District: c.District, Need: c.Need}
		if i < len(people) {
			l.Id = people[i].id
		}
		s.Commands = append(s.Commands, l)
	}
	for _, x := range spoken {
		s.Calls = append(s.Calls, callToLog(x.call, x.id))
	}
	for _, e := range events {
		s.Events = append(s.Events, &logpb.Event{
			Tick: num(e.Tick), Kind: string(e.Kind), Role: roleToWire(e.Role), Item: e.Item, District: e.District, Need: e.Need,
			State: uint32(e.State), Reason: string(e.Reason), Result: string(e.Result), Outcome: string(e.Outcome),
		})
	}
	return &logpb.Record{Body: &logpb.Record_Step{Step: s}}
}

// roleFromLog reads a seat, or none.
func roleFromLog(r pb.Role) rules.Role {
	role, _ := roleFromWire(r)
	return role
}

func commandFromLog(c *logpb.Command) rules.Command {
	return rules.Command{
		Role: roleFromLog(c.GetRole()), Kind: rules.Kind(c.GetKind()), //nolint:gosec // Written from a Kind.
		Item: c.GetItem(), District: c.GetDistrict(), Need: c.GetNeed(),
	}
}

func callToLog(c bots.Call, id uint64) *logpb.Call {
	return &logpb.Call{From: roleToWire(c.From), Kind: string(c.Kind), District: c.District, Tool: c.Tool, Id: id}
}

func callFromLog(c *logpb.Call) bots.Call {
	return bots.Call{From: roleFromLog(c.GetFrom()), Kind: bots.CallKind(c.GetKind()), District: c.GetDistrict(), Tool: c.GetTool()}
}

func eventsFromLog(all []*logpb.Event) []rules.Event {
	var out []rules.Event
	for _, e := range all {
		out = append(out, rules.Event{
			Tick: int(e.GetTick()), Kind: rules.EventKind(e.GetKind()), Role: roleFromLog(e.GetRole()),
			Item: e.GetItem(), District: e.GetDistrict(), Need: e.GetNeed(), State: rules.State(e.GetState()), //nolint:gosec // Written from a State.
			Reason: rules.Reason(e.GetReason()), Result: rules.Result(e.GetResult()), Outcome: rules.Outcome(e.GetOutcome()),
		})
	}
	return out
}

func (t *tally) toLog() *logpb.Tally {
	l := &logpb.Tally{Repairs: num(t.repairs), RepairTicks: num(t.repairTicks), Tools: num(t.tools), Wrong: num(t.wrong)}
	for at, since := range t.open {
		l.Open = append(l.Open, &logpb.OpenFault{Attack: at.attack, District: at.district, Need: at.need, Since: num(since)})
	}
	return l
}

func tallyFromLog(l *logpb.Tally) *tally {
	t := newTally()
	t.repairs, t.repairTicks, t.tools, t.wrong = int(l.GetRepairs()), int(l.GetRepairTicks()), int(l.GetTools()), int(l.GetWrong())
	for _, o := range l.GetOpen() {
		t.open[target{o.GetAttack(), o.GetDistrict(), o.GetNeed()}] = int(o.GetSince())
	}
	return t
}

// revive brings a room back from its log. Nobody is connected to it yet, so
// bots have all the seats until the players return. If the match ended in the
// last record, its result may not have been noted.
func (h *Hub) revive(code string, records [][]byte, at Place) (*room, *Result, error) {
	r := newRoom(h, code)
	r.at = at
	var result *Result
	for i, data := range records {
		rec := &logpb.Record{}
		if err := proto.Unmarshal(data, rec); err != nil {
			return nil, nil, err
		}
		var err error
		if s := rec.GetSnapshot(); s != nil && i == 0 {
			err = r.load(s)
		} else if st := rec.GetStep(); st != nil && i > 0 && r.phase == pb.Phase_PHASE_PLAYING {
			result, err = r.replay(st)
		} else {
			err = errors.New("the log does not begin with a snapshot, or goes on after the end")
		}
		if err != nil {
			return nil, nil, err
		}
	}
	if len(records) == 0 {
		return nil, nil, errors.New("the log is empty")
	}
	now := time.Now()
	r.activeAt, r.overAt, r.savedTick = now, now, r.tick
	for _, p := range r.players {
		p.expected = !p.away
		p.away, p.awayAt = true, now
	}
	if r.match != nil {
		for role := rules.Watcher; role <= rules.Timer; role++ {
			r.table.Return(role, r.match.View(role))
		}
		r.startedAt = r.began(now)
	}
	return r, result, nil
}

func (r *room) load(s *logpb.Snapshot) error {
	r.phase, r.beginner, r.level = s.GetPhase(), s.GetBeginner(), s.GetBotLevel()
	r.number = s.GetNumber()
	r.storm, r.report, r.struckAt = s.GetStorm(), s.GetStormReport(), time.UnixMilli(s.GetStruckAtUnixMs())
	for _, q := range s.GetPlayers() {
		p := newPlayer(q.GetNickname(), &pb.Welcome{Code: r.code, Rulebook: r.hub.rulebook})
		if copy(p.token[:], q.GetTokenHash()) != len(p.token) {
			return errors.New("a player has no token")
		}
		p.role, p.away = roleFromLog(q.GetRole()), q.GetAway()
		p.use(q.GetHighestId())
		for _, a := range q.GetAnswers() {
			p.answered[a.GetId()] = a.GetReason()
		}
		for _, c := range q.GetCalls() {
			p.box.call(c)
		}
		if a := q.GetAbout(); a != nil {
			p.about = &ended{match: a.GetMatch(), role: roleFromLog(a.GetRole()), won: a.GetWon()}
		}
		r.players = append(r.players, p)
	}
	m := s.GetMatch()
	if m == nil {
		if r.phase != pb.Phase_PHASE_LOBBY {
			return errors.New("the match is missing")
		}
		return nil
	}
	if m.GetCards() != r.hub.cards {
		return errors.New("the cards have changed since")
	}
	cfg := r.hub.cfg
	cfg.Beginner = r.beginner
	match, err := rules.Restore(m.GetState(), cfg)
	if err != nil {
		return err
	}
	r.id, r.seed, r.match, r.tick, r.tally = m.GetId(), m.GetSeed(), match, int(m.GetTick()), tallyFromLog(m.GetTally())
	level := r.hub.level(r.level)
	// Dice of their own, or the bots would throw again what they threw before.
	r.table = bots.NewTable(newSeedFrom(r.seed)+uint64(num(r.tick))*0x9e3779b97f4a7c15, r.hub.guide, level, level)
	var mail []bots.Mail
	for _, x := range m.GetMail() {
		mail = append(mail, bots.Mail{To: roleFromLog(x.GetTo()), At: int(x.GetAt()), Call: callFromLog(x.GetCall())})
	}
	r.table.SetMail(mail)
	return nil
}

// replay plays the ticks up to and including the one in the record. What the
// players were told then, they are told again when they return.
func (r *room) replay(s *logpb.Step) (*Result, error) {
	if int(s.GetTick()) <= r.tick {
		return nil, fmt.Errorf("tick %d comes after tick %d", s.GetTick(), r.tick)
	}
	for r.tick++; r.tick < int(s.GetTick()); r.tick++ {
		if events := r.match.Step(r.tick, nil); len(events) > 0 {
			return nil, fmt.Errorf("tick %d plays back differently", r.tick)
		}
		r.hearAgain()
	}
	var cmds []rules.Command
	var people []queued
	for _, c := range s.GetCommands() {
		cmd := commandFromLog(c)
		cmds = append(cmds, cmd)
		if c.GetId() > 0 {
			p := r.inSeat(cmd.Role)
			people = append(people, queued{from: p, id: c.GetId(), cmd: cmd})
		}
	}
	events := r.match.Step(r.tick, cmds)
	if !slices.Equal(events, eventsFromLog(s.GetEvents())) {
		return nil, fmt.Errorf("tick %d plays back differently", r.tick)
	}
	for _, c := range s.GetCalls() {
		call := callFromLog(c)
		r.table.Say(call.From, call, r.tick)
		if p := r.inSeat(call.From); p != nil {
			p.use(c.GetId())
			r.settle(p, c.GetId(), "")
		}
	}
	for _, q := range people {
		if q.from != nil {
			q.from.use(q.id)
		}
	}
	r.answer(people)
	r.hearAgain()
	r.tally.add(events)
	if len(events) > 0 && events[len(events)-1].Kind == rules.MatchEnded {
		r.phase = pb.Phase_PHASE_OVER
		result := r.finish(events[len(events)-1].Outcome)
		return &result, nil
	}
	return nil, nil //nolint:nilnil // Most ticks have no result.
}

// hearAgain passes on calls to people, and takes old ones from the bots.
func (r *room) hearAgain() {
	for role := rules.Watcher; role <= rules.Timer; role++ {
		if p := r.inSeat(role); p != nil {
			r.passTo(p)
		} else {
			r.table.Heard(role, r.tick-staleSeconds*r.hub.guide.TicksPerSecond)
		}
	}
}

// inSeat finds who has a seat.
func (r *room) inSeat(role rules.Role) *player {
	i := slices.IndexFunc(r.players, func(p *player) bool { return p.role == role && role != 0 })
	if i < 0 {
		return nil
	}
	return r.players[i]
}
