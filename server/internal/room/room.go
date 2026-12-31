// Package room runs rooms: the lobby, the live match and what each player is
// sent.
package room

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"log/slog"
	"maps"
	"slices"
	"strings"
	"time"

	"failcity/server/internal/bots"
	pb "failcity/server/internal/failcityv1"
	logpb "failcity/server/internal/logv1"
	"failcity/server/internal/rules"
)

// Why a request was refused or a connection ended, besides the reasons that
// the rules give. The words are in locales/.
const (
	BadNickname    = "bad-nickname"
	NicknameTaken  = "nickname-taken"
	NoSuchRoom     = "no-such-room"
	NoSuchSeat     = "no-such-seat"
	RoomFull       = "room-full"
	AlreadyStarted = "already-started"
	NotStarted     = "not-started"
	SeatTaken      = "seat-taken"
	NotHost        = "not-host"
	UnknownLevel   = "unknown-level"
	UnknownCall    = "unknown-call"
	TooManyRooms   = "too-many-rooms"
	TooManyTries   = "too-many-tries"
	ServerFull     = "server-full"
	TooOld         = "too-old"
	JoinFirst      = "join-first"
	StillPlaying   = "still-playing"
	BadAnswer      = "bad-answer"
	AnsweredBefore = "answered-before"

	YouLeft        = "you-left"
	RoomIdle       = "room-idle"
	RoomClosed     = "room-closed"
	ServerStopping = "server-stopping"
	ServerTrouble  = "server-trouble"
)

const (
	seats = 6
	// idWindow is how many answers are remembered for each player.
	idWindow = 64
	// A server that was frozen for longer than this goes on from where it was,
	// because nobody could act in the meantime.
	mostTicksLate = 20
)

type player struct {
	name   string
	token  [sha256.Size]byte // only its hash
	role   rules.Role        // zero while standing
	box    *box
	away   bool
	awayAt time.Time
	// After a takeover: was there before, so the clock waits for them.
	expected bool
	highest  uint64
	// A request is in waiting until the match has dealt with it, and then its
	// answer is in answered.
	waiting  map[uint64]bool
	answered map[uint64]string
	// The player may answer the questions about this match.
	about *ended
}

func newPlayer(name string, w *pb.Welcome) *player {
	return &player{name: name, waiting: map[uint64]bool{}, answered: map[uint64]string{}, box: newBox(w)}
}

// use notes the id of a request and forgets answers that are too old.
func (p *player) use(id uint64) {
	p.highest = max(p.highest, id)
	p.box.used(id)
	if p.highest > idWindow {
		maps.DeleteFunc(p.answered, func(old uint64, _ string) bool { return old <= p.highest-idWindow })
	}
}

// ended is a finished match as one player saw it.
type ended struct {
	match string
	role  rules.Role
	won   bool
}

// queued is a command that waits for the next tick.
type queued struct {
	from *player
	id   uint64
	cmd  rules.Command
}

// said is a quick call that waits for the next tick, to be saved with it.
type said struct {
	from *player
	id   uint64
	call bots.Call
}

// room belongs to one goroutine. Everything else reaches it through do.
type room struct {
	hub    *Hub
	code   string
	inbox  chan func()
	clock  *time.Ticker
	gone   chan struct{}
	closed bool

	players  []*player // in the order they came, so the first is the host
	phase    pb.Phase
	beginner bool
	level    string
	activeAt time.Time

	id        string
	match     *rules.Match
	table     *bots.Table
	startedAt time.Time
	overAt    time.Time
	tick      int
	seed      uint64
	queue     []queued
	calls     []said
	tally     *tally

	storm    bool // the host wants it
	struckAt time.Time
	report   *pb.StormReport // nil until it has struck. Never changed, only replaced.

	at        Place // the end of this room's log
	savedTick int
	number    uint64    // rises with every new owner
	trust     uint64    // the hub's trust when we last proved that the room is ours
	left      bool      // goes on elsewhere, so nobody may be told that it is gone
	hold      time.Time // after a takeover the clock waits until then at most
	// A request changed the room, so it has to be saved. The players learn of
	// it afterwards, from after and from tellRoom.
	changed bool
	after   []func()
}

func newRoom(h *Hub, code string) *room {
	return &room{
		hub: h, code: code, inbox: make(chan func(), 32), gone: make(chan struct{}),
		clock: time.NewTicker(h.tick),
		phase: pb.Phase_PHASE_LOBBY, level: h.defaultLevel(), activeAt: time.Now(),
		number: 1, trust: h.trust(),
	}
}

// do runs f in the room's goroutine and waits for it. It returns false if the
// room has closed.
func (r *room) do(f func()) bool {
	done := make(chan struct{})
	select {
	case r.inbox <- func() { f(); close(done) }:
	case <-r.gone:
		return false
	}
	select {
	case <-done:
		return true
	case <-r.gone:
		return false
	}
}

func (r *room) run() {
	defer close(r.gone)
	defer r.clock.Stop()
	for !r.closed {
		select {
		case f := <-r.inbox:
			if r.ours() {
				f()
			}
		case <-r.clock.C:
			if r.ours() {
				r.onTick(time.Now())
			}
		case <-r.hub.ctx.Done():
			if r.hub.log.Lasts() {
				r.pause()
			} else {
				r.close(ServerStopping)
			}
		}
	}
}

// ours makes sure that no other server has taken the room while this one was
// asleep or cut off. Only a write can prove it. If that fails, the room ends
// here.
func (r *room) ours() bool {
	now := r.hub.trust()
	if now != 0 && now == r.trust {
		return true
	}
	if !r.keep() {
		return false
	}
	r.trust = now
	return true
}

// began works out when the match would have begun if this tick were due now. It
// is half a tick early, so the clock always rings in the middle of a tick. On
// the edge, a clock that is a little late or early gives none and then two.
func (r *room) began(now time.Time) time.Time {
	return now.Add(-time.Duration(r.tick)*r.hub.tick - r.hub.tick/2)
}

// waiting reports whether the clock still waits for somebody after a takeover.
func (r *room) waiting(now time.Time) bool {
	if r.hold.IsZero() {
		return false
	}
	if now.Before(r.hold) && slices.ContainsFunc(r.players, func(p *player) bool { return p.expected && p.away }) {
		return true
	}
	r.hold, r.startedAt = time.Time{}, r.began(now)
	return false
}

func (r *room) close(reason string) {
	for _, p := range r.players {
		p.box.leave(reason)
	}
	r.hub.log.Drop(r.code, r.at)
	r.closed = true
	slog.Info("room closed", "reason", reason, "ticks", r.tick)
}

// pause ends the room here and leaves it to the next server. Nobody is told
// goodbye, because a browser would then give up its seat.
func (r *room) pause() {
	if s, err := r.snapshot(); err != nil {
		slog.Error("cannot save the room", "err", err)
	} else if err := r.append(&logpb.Record{Body: &logpb.Record_Snapshot{Snapshot: s}}, true); err != nil {
		slog.Error("cannot save the room", "err", err)
	}
	r.letGo()
}

func (r *room) letGo() {
	for _, p := range r.players {
		p.box.hangUp()
	}
	r.closed, r.left = true, true
	if k := r.hub.keeper; k != nil {
		k.wake()
	}
	slog.Info("room left for another server", "ticks", r.tick)
}

func (r *room) onTick(now time.Time) {
	before := len(r.players)
	for _, p := range slices.Clone(r.players) {
		if p.away && now.Sub(p.awayAt) >= r.hub.limits.Away {
			r.remove(p)
		}
	}
	if len(r.players) == 0 {
		r.close(RoomClosed)
		return
	}
	if len(r.players) < before {
		if !r.keep() {
			return
		}
		r.tellRoom()
	}
	switch r.phase {
	case pb.Phase_PHASE_LOBBY:
		if now.Sub(r.activeAt) >= r.hub.limits.LobbyIdle {
			r.close(RoomIdle)
		}
	case pb.Phase_PHASE_PLAYING:
		if r.waiting(now) || !r.calm(now) {
			return
		}
		due := int(now.Sub(r.startedAt) / r.hub.tick)
		if late := due - r.tick; late > mostTicksLate {
			r.startedAt = r.startedAt.Add(time.Duration(late-1) * r.hub.tick)
			due = r.tick + 1
		}
		for r.phase == pb.Phase_PHASE_PLAYING && !r.closed && r.tick < due {
			r.step(now)
		}
		r.strike(now)
	case pb.Phase_PHASE_OVER:
		if now.Sub(r.overAt) >= r.hub.limits.AfterMatch {
			r.close(RoomClosed)
		}
	}
}

// step plays one tick: decide, save, and only then tell the players.
func (r *room) step(now time.Time) {
	r.tick++
	people, spoken := r.queue, r.calls
	r.queue, r.calls = nil, nil
	cmds := make([]rules.Command, 0, len(people))
	for _, q := range people {
		cmds = append(cmds, q.cmd)
	}
	// The rules number refusals by role, in the order the commands came.
	// People's commands go first, so a bot that has just taken over cannot
	// shift their numbers.
	cmds = append(cmds, r.table.Next(r.tick, r.match.View)...)
	events := r.match.Step(r.tick, cmds)
	// An empty record each second tells the next server how far we came.
	news := len(cmds)+len(spoken)+len(events) > 0 || r.tick-r.savedTick >= r.hub.guide.TicksPerSecond
	if news && !r.saved(r.append(stepToLog(r.tick, people, cmds, spoken, events), false)) {
		return
	}
	for _, s := range spoken {
		r.table.Say(s.call.From, s.call, r.tick)
		r.settle(s.from, s.id, "")
	}

	views := r.answer(people)
	for _, p := range r.players {
		if p.away {
			continue
		}
		v, ok := views[p.role]
		if !ok {
			v = r.match.View(p.role)
		}
		p.box.setView(toView(v))
	}
	r.passCalls()
	r.tally.add(events)
	if len(events) > 0 && events[len(events)-1].Kind == rules.MatchEnded {
		r.phase, r.overAt = pb.Phase_PHASE_OVER, now
		r.note(r.finish(events[len(events)-1].Outcome))
		if r.keep() {
			r.tellRoom()
		}
		return
	}
	if r.tick%(snapshotSeconds*r.hub.guide.TicksPerSecond) == 0 {
		r.keep()
	}
}

// answer tells people whether their commands were accepted, and returns the
// views that it needed.
func (r *room) answer(people []queued) map[rules.Role]rules.RoleView {
	views := map[rules.Role]rules.RoleView{}
	sent := map[rules.Role]int{}
	for _, q := range people {
		role := q.cmd.Role
		if _, ok := views[role]; !ok {
			views[role] = r.match.View(role)
		}
		reason := ""
		for _, no := range views[role].Refused {
			if no.Command == sent[role] {
				reason = string(no.Reason)
			}
		}
		sent[role]++
		if q.from != nil { // nobody, if the player has left since
			r.settle(q.from, q.id, reason)
		}
	}
	return views
}

// finish says how the match went and lets the players judge it.
func (r *room) finish(winner rules.Outcome) Result {
	t := r.tally
	m := &MatchResult{
		Winner: string(winner), Seconds: r.tick / r.hub.guide.TicksPerSecond,
		PeopleLeft: r.match.View(rules.Watcher).People, Beginner: r.beginner, BotLevel: r.level,
		Repairs: t.repairs, ToolsUsed: t.tools, WrongTools: t.wrong,
	}
	if t.repairs > 0 {
		m.RepairSeconds = float64(t.repairTicks) / float64(t.repairs*r.hub.guide.TicksPerSecond)
	}
	for _, p := range r.players {
		breaker := p.role >= rules.Planner
		p.about = &ended{match: r.id, role: p.role, won: breaker == (winner == rules.BreakersWin)}
		if !p.away {
			m.Players = append(m.Players, p.role.String())
		}
	}
	return Result{Kind: "match", Match: r.id, Result: m}
}

// note keeps a result. Losing one is a pity, but no reason to stop a room.
func (r *room) note(res Result) bool {
	res.At = time.Now().UTC()
	if err := r.hub.results.Save(res); err != nil {
		slog.Error("cannot save a result", "err", err)
		return false
	}
	return true
}

func (r *room) feedback(p *player, f *pb.Feedback) string {
	const mostFun = 5
	switch {
	case f.GetFun() < 1 || f.GetFun() > mostFun:
		return BadAnswer
	case p.about == nil:
		return AnsweredBefore
	}
	ok := r.note(Result{Kind: "answer", Match: p.about.match, Answer: &AnswerResult{
		Role: p.about.role.String(), Won: p.about.won, Fun: int(f.GetFun()), PlayAgain: f.GetPlayAgain(),
	}})
	if !ok {
		return ServerTrouble
	}
	p.about, r.changed = nil, true
	return ""
}

// rematch takes everybody back to the lobby. They keep their seats.
func (r *room) rematch(p *player) string {
	switch {
	case r.phase == pb.Phase_PHASE_PLAYING:
		return StillPlaying
	case p != r.players[0]:
		return NotHost
	case r.phase == pb.Phase_PHASE_LOBBY:
		return ""
	}
	r.phase, r.activeAt = pb.Phase_PHASE_LOBBY, time.Now()
	r.id, r.match, r.table, r.tally, r.report = "", nil, nil, nil, nil
	r.tick, r.savedTick, r.changed = 0, 0, true
	r.after = append(r.after, func() {
		for _, q := range r.players {
			q.box.forget()
		}
	})
	return ""
}

func (r *room) passCalls() {
	for _, p := range r.players {
		if !p.away {
			r.passTo(p)
		}
	}
}

func (r *room) passTo(p *player) {
	for _, c := range r.table.Heard(p.role, r.tick) {
		p.box.call(&pb.HeardCall{
			Tick: num(r.tick), From: roleToWire(c.From), Kind: callToWire[c.Kind], District: c.District, Tool: c.Tool,
		})
	}
}

// admit adds a new player, or says why not.
func (r *room) admit(name string, id uint64) (*player, string) {
	switch {
	case r.phase != pb.Phase_PHASE_LOBBY:
		return nil, AlreadyStarted
	case len(r.players) >= seats:
		return nil, RoomFull
	case slices.ContainsFunc(r.players, func(p *player) bool { return strings.EqualFold(p.name, name) }):
		return nil, NicknameTaken
	}
	token := rand.Text()
	p := newPlayer(name, &pb.Welcome{Code: r.code, Token: token, Rulebook: r.hub.rulebook})
	p.token = sha256.Sum256([]byte(token))
	p.use(id)
	r.players = append(r.players, p)
	r.activeAt = time.Now()
	if !r.keep() {
		return nil, ServerTrouble
	}
	return p, ""
}

func (r *room) byToken(token string) *player {
	hash := sha256.Sum256([]byte(token))
	for _, p := range r.players {
		if subtle.ConstantTimeCompare(p.token[:], hash[:]) == 1 {
			p.box.knows(token)
			return p
		}
	}
	return nil
}

// connect gives a player a connection, and their seat back if a bot has it.
func (r *room) connect(p *player, cut func()) int {
	if r.phase != pb.Phase_PHASE_LOBBY {
		if p.away {
			r.table.Leave(p.role)
		}
		p.box.setView(toView(r.match.View(p.role)))
	}
	p.away = false
	r.tellRoom()
	return p.box.attach(cut)
}

func (r *room) disconnect(p *player, connection int) {
	if !p.box.detach(connection) || !slices.Contains(r.players, p) {
		return
	}
	p.away, p.awayAt = true, time.Now()
	if r.phase != pb.Phase_PHASE_LOBBY {
		r.table.Return(p.role, r.match.View(p.role))
	}
	r.tellRoom()
}

// remove takes a player out for good. During a match the bot keeps the seat.
// The caller saves the room and tells it.
func (r *room) remove(p *player) {
	r.players = slices.DeleteFunc(r.players, func(q *player) bool { return q == p })
	if !p.away && r.phase != pb.Phase_PHASE_LOBBY {
		r.table.Return(p.role, r.match.View(p.role))
	}
}

func (r *room) handle(p *player, connection int, m *pb.ClientMessage) {
	if !p.box.current(connection) || !slices.Contains(r.players, p) {
		return
	}
	switch m.Body.(type) {
	case *pb.ClientMessage_StillHere:
		p.box.hasRead(m.GetStillHere().GetNumber())
		return
	case *pb.ClientMessage_NeedPicture:
		p.box.needPicture()
		return
	case *pb.ClientMessage_CreateRoom, *pb.ClientMessage_JoinRoom, *pb.ClientMessage_Resume:
		// They are in already, so our welcome must have been lost.
		p.box.greetAgain()
		return
	}

	id := m.Id
	if id == 0 || p.waiting[id] {
		return
	}
	if reason, ok := p.answered[id]; ok {
		p.box.repeat(&pb.Answer{Id: id, Reason: reason})
		return
	}
	if p.highest >= idWindow && id <= p.highest-idWindow {
		// It may have been done already, and the answer is forgotten.
		p.box.repeat(&pb.Answer{Id: id, Reason: TooOld})
		return
	}
	p.use(id)
	r.activeAt = time.Now()

	if act := m.GetAct(); act != nil {
		cmd, reason := r.command(p, act)
		if reason != "" {
			r.settle(p, id, reason)
			return
		}
		p.waiting[id] = true
		r.queue = append(r.queue, queued{from: p, id: id, cmd: cmd})
		return
	}
	if s := m.GetSay(); s != nil {
		call, reason := r.say(p, s)
		if reason != "" {
			r.settle(p, id, reason)
			return
		}
		p.waiting[id] = true
		r.calls = append(r.calls, said{from: p, id: id, call: call})
		return
	}
	reason := r.request(p, m)
	p.answered[id] = reason
	if r.changed {
		after := r.after
		r.changed, r.after = false, nil
		if !r.keep() {
			return
		}
		for _, f := range after {
			f()
		}
		r.tellRoom()
	}
	r.settle(p, id, reason)
}

func (r *room) settle(p *player, id uint64, reason string) {
	delete(p.waiting, id)
	p.answered[id] = reason
	p.box.answer(&pb.Answer{Id: id, Reason: reason})
}

// request does everything except commands and calls, and returns why it was
// refused.
func (r *room) request(p *player, m *pb.ClientMessage) string {
	lobby := r.phase == pb.Phase_PHASE_LOBBY
	switch b := m.Body.(type) {
	case *pb.ClientMessage_Leave:
		r.remove(p)
		r.changed = true
		r.after = append(r.after, func() { p.box.leave(YouLeft) })
		return ""
	case *pb.ClientMessage_PickSeat:
		if !lobby {
			return AlreadyStarted
		}
		return r.pickSeat(p, b.PickSeat.GetRole())
	case *pb.ClientMessage_Settings:
		switch {
		case !lobby:
			return AlreadyStarted
		case p != r.players[0]:
			return NotHost
		case !r.hub.hasLevel(b.Settings.GetBotLevel()):
			return UnknownLevel
		}
		r.beginner, r.level = b.Settings.GetBeginner(), b.Settings.GetBotLevel()
		r.storm = b.Settings.GetStorm() && r.hub.canStorm()
		r.changed = true
		return ""
	case *pb.ClientMessage_Rematch:
		return r.rematch(p)
	case *pb.ClientMessage_Feedback:
		return r.feedback(p, b.Feedback)
	case *pb.ClientMessage_Start:
		switch {
		case !lobby:
			return AlreadyStarted
		case p != r.players[0]:
			return NotHost
		}
		r.start()
		return ""
	}
	return string(rules.UnknownItem)
}

func (r *room) pickSeat(p *player, want pb.Role) string {
	role, ok := roleFromWire(want)
	if !ok && want != pb.Role_ROLE_UNSPECIFIED {
		return NoSuchSeat
	}
	if ok && slices.ContainsFunc(r.players, func(q *player) bool { return q != p && q.role == role }) {
		return SeatTaken
	}
	p.role, r.changed = role, true
	return ""
}

func (r *room) start() {
	for _, p := range r.players {
		for role := rules.Watcher; p.role == 0; role++ {
			if !slices.ContainsFunc(r.players, func(q *player) bool { return q.role == role }) {
				p.role = role
			}
		}
	}
	cfg := r.hub.cfg
	cfg.Beginner = r.beginner
	// The seed decides which cards are dealt, so it is never sent to anyone.
	r.seed = r.hub.seed()
	level := r.hub.level(r.level)
	r.id = rand.Text()
	r.tally = newTally()
	r.match = rules.New(r.seed, cfg)
	r.table = bots.NewTable(newSeedFrom(r.seed), r.hub.guide, level, level)
	r.phase, r.startedAt, r.hold = pb.Phase_PHASE_PLAYING, r.began(time.Now()), time.Time{}
	r.clock.Reset(r.hub.tick)
	r.changed = true
	r.after = append(r.after, func() {
		for _, p := range r.players {
			if !p.away {
				r.table.Leave(p.role)
				p.box.setView(toView(r.match.View(p.role)))
			}
		}
	})
	slog.Info("match started", "people", len(r.players))
}

// command checks a request to act. Only ids from the rulebook go further, so a
// player's own text never reaches the rules or the log.
func (r *room) command(p *player, a *pb.Act) (rules.Command, string) {
	switch r.phase {
	case pb.Phase_PHASE_LOBBY:
		return rules.Command{}, NotStarted
	case pb.Phase_PHASE_OVER:
		return rules.Command{}, string(rules.MatchOver)
	}
	c := rules.Command{Role: p.role, Item: a.GetItem(), District: a.GetDistrict(), Need: a.GetNeed()}
	known := r.hub.attacks
	switch a.GetKind() {
	case pb.ActKind_ACT_KIND_PLAY_CARD:
		c.Kind = rules.PlayCard
	case pb.ActKind_ACT_KIND_FAKE_SYMPTOM:
		c.Kind = rules.FakeSymptom
	case pb.ActKind_ACT_KIND_USE_TOOL:
		c.Kind, known = rules.UseTool, r.hub.tools
	default:
		return rules.Command{}, string(rules.UnknownItem)
	}
	if !known[c.Item] {
		return rules.Command{}, string(rules.UnknownItem)
	}
	if !r.hub.districts[c.District] || (c.Need != "" && !r.hub.districts[c.Need]) {
		return rules.Command{}, string(rules.UnknownTarget)
	}
	return c, ""
}

// say checks a quick call. Its ids are compared with the rulebook too.
func (r *room) say(p *player, s *pb.Say) (bots.Call, string) {
	switch r.phase {
	case pb.Phase_PHASE_LOBBY:
		return bots.Call{}, NotStarted
	case pb.Phase_PHASE_OVER:
		return bots.Call{}, string(rules.MatchOver)
	}
	kind, ok := callFromWire[s.GetKind()]
	breaker := p.role >= rules.Planner
	if !ok || breaker != (kind == bots.Strike) {
		return bots.Call{}, UnknownCall
	}
	if !r.hub.districts[s.GetDistrict()] {
		return bots.Call{}, string(rules.UnknownTarget)
	}
	needsTool := kind == bots.UseTool || kind == bots.DidntHelp
	if needsTool != (s.GetTool() != "") || (needsTool && !r.hub.tools[s.GetTool()]) {
		return bots.Call{}, string(rules.UnknownItem)
	}
	return bots.Call{From: p.role, Kind: kind, District: s.GetDistrict(), Tool: s.GetTool()}, ""
}

// tellRoom sends everybody who sits where.
func (r *room) tellRoom() {
	if len(r.players) == 0 {
		return
	}
	for _, p := range r.players {
		m := &pb.Room{
			Phase: r.phase, CityMode: pb.CityMode_CITY_MODE_SIMULATED,
			Beginner: r.beginner, BotLevel: r.level, Host: r.players[0].name, You: p.name,
			Storm: r.storm && r.hub.canStorm(), CanStorm: r.hub.canStorm(), StormReport: r.report,
		}
		for role := rules.Watcher; role <= rules.Timer; role++ {
			s := &pb.Seat{Role: roleToWire(role), Bot: true}
			for _, q := range r.players {
				if q.role == role {
					s.Nickname, s.Bot = q.name, q.away
				}
			}
			m.Seats = append(m.Seats, s)
		}
		for _, q := range r.players {
			if q.role == 0 {
				m.Standing = append(m.Standing, q.name)
			}
		}
		p.box.setRoom(m)
	}
}

func roleToWire(r rules.Role) pb.Role { return pb.Role(r) }

func roleFromWire(r pb.Role) (rules.Role, bool) {
	if r < pb.Role_ROLE_WATCHER || r > pb.Role_ROLE_TIMER {
		return 0, false
	}
	return rules.Role(r), true //nolint:gosec // Checked just above.
}

var callFromWire = map[pb.CallKind]bots.CallKind{
	pb.CallKind_CALL_KIND_USE_TOOL:    bots.UseTool,
	pb.CallKind_CALL_KIND_LOOK_AT:     bots.LookAt,
	pb.CallKind_CALL_KIND_FALSE_ALARM: bots.FalseAlarm,
	pb.CallKind_CALL_KIND_DIDNT_HELP:  bots.DidntHelp,
	pb.CallKind_CALL_KIND_STRIKE:      bots.Strike,
}

var callToWire = func() map[bots.CallKind]pb.CallKind {
	out := map[bots.CallKind]pb.CallKind{}
	for k, v := range callFromWire {
		out[v] = k
	}
	return out
}()
