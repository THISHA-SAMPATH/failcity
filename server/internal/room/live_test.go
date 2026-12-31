package room_test

import (
	"bytes"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"

	pb "failcity/server/internal/failcityv1"
	"failcity/server/internal/room"
	"failcity/server/internal/rules"
)

// playful makes a person do something their role allows about every two
// seconds.
func playful(cfg rules.Config) func(*person) *pb.ClientMessage {
	guide := cfg.Guide()
	return func(p *person) *pb.ClientMessage {
		if p.dice.IntN(20) != 0 {
			return nil
		}
		var v *pb.View
		var role pb.Role
		waiting := 0
		p.get(func() {
			v, waiting = p.view, len(p.pending)
			for _, s := range p.room.GetSeats() {
				if s.GetNickname() == p.name {
					role = s.GetRole()
				}
			}
		})
		if v == nil || waiting > 3 || v.GetOutcome() != string(rules.Undecided) {
			return nil
		}
		district := guide.Districts[p.dice.IntN(len(guide.Districts))].ID
		tool := guide.Tools[p.dice.IntN(len(guide.Tools))].ID
		switch role {
		case pb.Role_ROLE_WATCHER, pb.Role_ROLE_DETECTIVE:
			return say(pb.CallKind_CALL_KIND_USE_TOOL, district, tool)
		case pb.Role_ROLE_FIXER:
			return act(pb.ActKind_ACT_KIND_USE_TOOL, tool, district, "")
		}
		if p.dice.IntN(5) == 0 {
			return say(pb.CallKind_CALL_KIND_STRIKE, district, "")
		}
		cards := v.GetHand().GetItems()
		if len(cards) == 0 {
			return nil
		}
		need := ""
		if l := v.GetLinks().GetItems(); p.dice.IntN(2) == 0 && len(l) > 0 {
			one := l[p.dice.IntN(len(l))]
			district, need = one.GetDistrict(), one.GetNeed()
		}
		return act(pb.ActKind_ACT_KIND_PLAY_CARD, cards[p.dice.IntN(len(cards))].GetId(), district, need)
	}
}

func TestSixPeopleFinishAMatchOnABadNetwork(t *testing.T) {
	t.Parallel()
	bad := link{loss: 0.05, delay: 200 * time.Millisecond, repeat: 0.1}
	cut := bad
	cut.cutIn = 60 * time.Second
	for name, l := range map[string]link{"losses": bad, "losses and disconnects": cut} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			inWorld(t, nil, func(w *world) { finishMatch(w, l) })
		})
	}
}

type request struct {
	role rules.Role
	id   uint64
}

// refusedAtOnce are the answers that need no tick, so they leave no record.
var refusedAtOnce = map[string]bool{
	string(rules.MatchOver): true, string(rules.UnknownItem): true, string(rules.UnknownTarget): true, room.TooOld: true,
}

func finishMatch(w *world, l link) {
	t := w.t
	people := w.sixPeople(l)
	code := people[1].roomCode()
	w.setCode(code)
	play := playful(w.cfg)
	for _, p := range people[1:] {
		p.get(func() { p.act = play })
	}
	patience := 700
	if w.sites != nil {
		patience = 2000 // the clock stands still after every kill
	}
	for i := 0; people[1].phase() != pb.Phase_PHASE_OVER; i++ {
		if i > patience {
			t.Fatal("the match did not end")
		}
		time.Sleep(time.Second)
	}
	if w.calm != nil {
		w.calm()
	}
	time.Sleep(20 * time.Second) // for the last repeats

	entries := w.log.Entries()
	commands := map[rules.Role]int{}
	done := map[request]int{}
	replay := rules.New(entries[0].Seed, w.cfg)
	tick := 0
	for i, e := range entries {
		if i == 0 {
			continue
		}
		for tick++; tick < e.Tick; tick++ {
			replay.Step(tick, nil)
		}
		for k, c := range e.Commands {
			commands[c.Role]++
			if id := e.IDs[k]; id > 0 {
				done[request{c.Role, id}]++
			}
		}
		if got := replay.Step(tick, e.Commands); !reflect.DeepEqual(got, e.Events) {
			t.Fatalf("tick %d plays back differently", tick)
		}
	}

	cuts, fulls, asked := 0, 0, 0
	for role, p := range people[1:] {
		role := pb.Role(role + 1) //nolint:gosec // 1 to 6.
		want, hash, ok := w.hub.Now(code, role)
		if !ok {
			t.Fatal("the room has gone")
		}
		if hash != replay.StateHash() {
			t.Fatal("the log does not give the same match")
		}
		p.get(func() {
			if !proto.Equal(p.view, want) {
				t.Errorf("%s ended with a different picture:\n got %v\nwant %v", p.name, p.view, want)
			}
			if len(p.pending) > 0 {
				t.Errorf("%s still waits for %d answers", p.name, len(p.pending))
			}
			acts := 0
			for _, reason := range p.answers {
				if reason != string(rules.MatchOver) {
					acts++
				}
			}
			asked += acts
			for id := range p.acts {
				reason, answered := p.answers[id]
				times := done[request{rules.Role(role), id}] //nolint:gosec // 1 to 6.
				if known := !refusedAtOnce[reason]; answered && known && times != 1 || times > 1 {
					t.Errorf("%s: request %d (%q) is in the log %d times", p.name, id, reason, times)
				}
			}
			// Without disconnects no bot ever plays, so every command in the
			// log is one that a person sent. Repeats must not add any.
			if l.cutIn == 0 && role >= pb.Role_ROLE_FIXER {
				want := 0
				for id := range p.acts {
					if reason, ok := p.answers[id]; ok && reason != string(rules.MatchOver) {
						want++
					}
				}
				if got := commands[rules.Role(role)]; got != want { //nolint:gosec // 1 to 6.
					t.Errorf("%s: the log has %d commands, but %d were answered", p.name, got, want)
				}
			}
			cuts += p.cuts
			fulls += p.fulls
		})
		if role <= pb.Role_ROLE_FIXER {
			if err := findLeak(role, p.raw, w.cfg.Guide()); err != nil {
				t.Errorf("%s was sent a secret: %v", p.name, err)
			}
		}
	}
	if (cuts > 0) != (l.cutIn > 0) || fulls <= 6 || asked < 100 {
		t.Errorf("the network was not bad enough to prove much: %d cuts, %d full pictures, %d requests", cuts, fulls, asked)
	}
	t.Logf("%d ticks, %d requests answered, %d cuts, %d full pictures", tick, asked, cuts, fulls)
	for _, p := range people[1:] {
		p.leave()
	}
}

// mayShow lists what each Keeper may be sent. It is written out here a second
// time on purpose, so that a new field has to be allowed twice.
var mayShow = map[pb.Role][]protoreflect.Name{
	pb.Role_ROLE_WATCHER:   {"tick", "end_tick", "people", "energy", "districts", "outcome", "symptoms", "readings"},
	pb.Role_ROLE_DETECTIVE: {"tick", "end_tick", "people", "energy", "districts", "outcome", "symptoms", "logs", "links"},
	pb.Role_ROLE_FIXER:     {"tick", "end_tick", "people", "energy", "districts", "outcome", "tools", "results"},
}

// findLeak reads everything a Keeper was sent and looks for what only
// Breakers, or other Keepers, may know.
func findLeak(role pb.Role, raw [][]byte, guide rules.Guide) error {
	views := 0
	for _, data := range raw {
		m := &pb.ServerMessage{}
		if err := proto.Unmarshal(data, m); err != nil {
			return err
		}
		if err := unknown(m.ProtoReflect()); err != nil {
			return err
		}
		if m.GetWelcome() != nil {
			continue // The rulebook names every attack, and everybody has it.
		}
		for _, a := range guide.Attacks {
			if bytes.Contains(data, []byte(a.ID)) {
				return fmt.Errorf("the attack %s in %v", a.ID, m)
			}
		}
		u := m.GetUpdate()
		for _, c := range u.GetCalls() {
			if c.GetFrom() > pb.Role_ROLE_FIXER || c.GetKind() == pb.CallKind_CALL_KIND_STRIKE {
				return fmt.Errorf("a Breaker's call: %v", c)
			}
		}
		if u.GetView() == nil {
			continue
		}
		views++
		var err error
		u.GetView().ProtoReflect().Range(func(f protoreflect.FieldDescriptor, _ protoreflect.Value) bool {
			for _, ok := range mayShow[role] {
				if f.Name() == ok {
					return true
				}
			}
			err = fmt.Errorf("the field %s", f.Name())
			return false
		})
		if err != nil {
			return err
		}
	}
	if views < 10 {
		return fmt.Errorf("only %d views were checked", views)
	}
	return nil
}

func unknown(m protoreflect.Message) error {
	if len(m.GetUnknown()) > 0 {
		return fmt.Errorf("unknown fields in %s", m.Descriptor().Name())
	}
	var err error
	m.Range(func(f protoreflect.FieldDescriptor, v protoreflect.Value) bool {
		switch {
		case f.Message() == nil:
		case f.IsList():
			for i := 0; i < v.List().Len() && err == nil; i++ {
				err = unknown(v.List().Get(i).Message())
			}
		default:
			err = unknown(v.Message())
		}
		return err == nil
	})
	return err
}

func TestTheLeakCheckFindsLeaks(t *testing.T) {
	t.Parallel()
	cfg, _ := load(t)
	fine := &pb.View{Tick: proto.Uint32(1), Tools: &pb.Tools{}}
	update := func(u *pb.Update) []byte {
		data, err := proto.Marshal(&pb.ServerMessage{Body: &pb.ServerMessage_Update{Update: u}})
		if err != nil {
			t.Fatal(err)
		}
		return data
	}
	var clean [][]byte
	for range 10 {
		clean = append(clean, update(&pb.Update{View: fine}))
	}
	if err := findLeak(pb.Role_ROLE_FIXER, clean, cfg.Guide()); err != nil {
		t.Fatalf("a clean record: %v", err)
	}
	for name, u := range map[string]*pb.Update{
		"attacks":        {View: &pb.View{Attacks: &pb.Attacks{}}},
		"an attack name": {View: &pb.View{Outcome: proto.String("slow-road")}},
		"breaker energy": {View: &pb.View{KeeperEnergy: proto.Uint32(3)}},
		"a strike":       {Calls: []*pb.HeardCall{{From: pb.Role_ROLE_PLANNER}}},
		"another role":   {View: &pb.View{Symptoms: &pb.Symptoms{}}},
	} {
		if findLeak(pb.Role_ROLE_FIXER, append(clean[:10:10], update(u)), cfg.Guide()) == nil {
			t.Errorf("missed: %s", name)
		}
	}
}

// Whatever the Breakers do that no Keeper could notice must not change one
// byte of what the Keepers are sent.
func TestKeepersCannotTellThatBreakersAreBusy(t *testing.T) {
	t.Parallel()
	const first, last = 5, 950 // ticks that both records surely hold
	record := func(t *testing.T, busy bool) (out [3][]string) {
		inWorld(t, nil, func(w *world) {
			t := w.t
			people := w.sixPeople(link{})
			for i := range 100 {
				if busy {
					p := people[4+i%3]
					// Played on a link that does not exist, so it is refused.
					p.ask(act(pb.ActKind_ACT_KIND_PLAY_CARD, "slow-road", "power", "metro"))
					p.ask(say(pb.CallKind_CALL_KIND_STRIKE, "water", ""))
				}
				time.Sleep(time.Second)
			}
			for i := range out {
				p := people[i+1]
				p.get(func() { out[i] = during(t, p.raw, first, last) })
			}
			people[5].get(func() {
				if calls := len(people[5].calls); busy != (calls >= 30) {
					t.Errorf("busy is %v, but a Breaker heard %d calls", busy, calls)
				}
			})
			for _, p := range people[1:] {
				p.leave()
			}
		})
		return out
	}
	quiet, busy := record(t, false), record(t, true)
	for i := range quiet {
		if len(quiet[i]) != last-first+1 || len(busy[i]) != len(quiet[i]) {
			t.Fatalf("%s was sent %d updates, or %d when the Breakers were busy", names[i+1], len(quiet[i]), len(busy[i]))
		}
		for j := range quiet[i] {
			if quiet[i][j] != busy[i][j] {
				t.Errorf("%s was sent %q, or %q when the Breakers were busy", names[i+1], quiet[i][j], busy[i][j])
				break
			}
		}
	}
}

// during returns the updates from one tick to another as they were sent. Their
// numbers are counted from the first of them, because how many came before
// depends on how the lobby's news was bundled.
func during(t *testing.T, raw [][]byte, first, last uint32) []string {
	t.Helper()
	var out []string
	var start uint64
	for _, data := range raw {
		m := &pb.ServerMessage{}
		if err := proto.Unmarshal(data, m); err != nil {
			t.Fatal(err)
		}
		u := m.GetUpdate()
		if u == nil {
			continue // a pulse
		}
		if tick := u.GetView().GetTick(); start == 0 && tick != first || tick > last {
			continue
		}
		if start == 0 {
			start = u.GetNumber()
		}
		u.Number -= start
		data, err := proto.MarshalOptions{Deterministic: true}.Marshal(m)
		if err != nil {
			t.Fatal(err)
		}
		out = append(out, string(data))
	}
	return out
}

func TestARepeatedCommandCountsOnce(t *testing.T) {
	t.Parallel()
	inWorld(t, nil, func(w *world) {
		t := w.t
		p := w.person("Asha", link{}).create()
		if no := p.must(pick(pb.Role_ROLE_FIXER)); no != "" {
			t.Fatal(no)
		}
		if no := p.must(start()); no != "" {
			t.Fatal(no)
		}
		m := act(pb.ActKind_ACT_KIND_USE_TOOL, "look-closer", "water", "")
		if no := p.must(m); no != "" {
			t.Fatal(no)
		}
		data, err := proto.Marshal(m)
		if err != nil {
			t.Fatal(err)
		}
		before := 0
		p.get(func() { before = len(p.raw) })
		for range 20 {
			if err := p.conn.Write(t.Context(), websocket.MessageBinary, data); err != nil {
				t.Fatal(err)
			}
		}
		time.Sleep(10 * time.Second)
		again := 0
		p.get(func() {
			for _, raw := range p.raw[before:] {
				s := &pb.ServerMessage{}
				if err := proto.Unmarshal(raw, s); err != nil {
					t.Error(err)
				}
				again += len(s.GetUpdate().GetAnswers())
			}
		})
		used := 0
		for _, e := range w.log.Entries() {
			for _, c := range e.Commands {
				if c.Role == rules.Fixer {
					used++
				}
			}
		}
		if used != 1 || again != 20 {
			t.Errorf("sent 21 times: used %d times and answered %d times more, want 1 and 20", used, again)
		}
		p.leave()
	})
}

func TestASeatIsKeptForAMinute(t *testing.T) {
	t.Parallel()
	inWorld(t, nil, func(w *world) {
		t := w.t
		people := w.sixPeople(link{})
		fixer, watcher := people[3], people[1]
		seat := func() *pb.Seat {
			var s *pb.Seat
			watcher.get(func() { s = watcher.room.GetSeats()[2] })
			return s
		}
		for _, away := range []time.Duration{50 * time.Second, 70 * time.Second} {
			fixer.leave()
			time.Sleep(2 * time.Second)
			if s := seat(); !s.GetBot() || s.GetNickname() != fixer.name {
				t.Fatalf("while away the seat is %v", s)
			}
			time.Sleep(away - 2*time.Second)
			back := w.person(fixer.name, link{})
			back.code, back.token = fixer.code, fixer.token
			back.create()
			time.Sleep(2 * time.Second)
			if away < time.Minute {
				if s := seat(); s.GetBot() || s.GetNickname() != fixer.name {
					t.Fatalf("after coming back the seat is %v", s)
				}
				fixer = back
				continue
			}
			<-back.done
			if back.goodbye != room.NoSuchSeat {
				t.Errorf("after %v: %q, want %q", away, back.goodbye, room.NoSuchSeat)
			}
			if s := seat(); !s.GetBot() || s.GetNickname() != "" {
				t.Errorf("after %v the seat is %v", away, s)
			}
		}
		for _, p := range people[1:] {
			if p != people[3] {
				p.leave()
			}
		}
	})
}

func TestASlowBrowserSlowsNobody(t *testing.T) {
	t.Parallel()
	inWorld(t, nil, func(w *world) {
		t := w.t
		slow := w.person("Slow", link{}).create()
		quick := w.person("Quick", link{}).join(slow.roomCode())
		if no := slow.must(pick(pb.Role_ROLE_WATCHER)); no != "" {
			t.Fatal(no)
		}
		if no := quick.must(pick(pb.Role_ROLE_FIXER)); no != "" {
			t.Fatal(no)
		}
		if no := slow.must(start()); no != "" {
			t.Fatal(no)
		}
		code, token := slow.code, slow.token
		slow.leave()

		// The same player again, now reading one message a second.
		c, res, err := websocket.Dial(t.Context(), "ws://gateway/play", &websocket.DialOptions{HTTPClient: w.front.client("10.0.0.2:1")})
		if err != nil {
			t.Fatal(err)
		}
		if res.Body != nil {
			_ = res.Body.Close()
		}
		defer func() { _ = c.CloseNow() }()
		write := func(m *pb.ClientMessage) {
			data, err := proto.Marshal(m)
			if err != nil {
				t.Fatal(err)
			}
			if err := c.Write(t.Context(), websocket.MessageBinary, data); err != nil {
				t.Fatal(err)
			}
		}
		write(&pb.ClientMessage{Id: 1, Body: &pb.ClientMessage_Resume{Resume: &pb.Resume{Code: code, Token: token}}})
		number, last := uint64(0), uint32(0)
		began := time.Now()
		var quickBegan uint32
		quick.get(func() { quickBegan = quick.view.GetTick() })
		for range 40 {
			time.Sleep(time.Second)
			write(stillHere(number))
			_, data, err := c.Read(t.Context())
			if err != nil {
				t.Fatal(err)
			}
			m := &pb.ServerMessage{}
			if err := proto.Unmarshal(data, m); err != nil {
				t.Fatal(err)
			}
			if u := m.GetUpdate(); u != nil {
				if number > 0 && u.GetNumber() != number+1 {
					t.Fatalf("update %d came after %d", u.GetNumber(), number)
				}
				number = u.GetNumber()
				if v := u.GetView(); v != nil {
					last = v.GetTick()
				}
			}
		}
		now := quickBegan + uint32(time.Since(began)/(100*time.Millisecond)) //nolint:gosec // Small.
		if last+50 < now {
			t.Errorf("the slow browser saw tick %d at tick %d: old updates pile up", last, now)
		}

		// Now it stops reading altogether.
		time.Sleep(60 * time.Second)
		quick.get(func() {
			now := quickBegan + uint32(time.Since(began)/(100*time.Millisecond)) //nolint:gosec // Small.
			if got := quick.view.GetTick(); got+1 < now {
				t.Errorf("the quick browser is at tick %d, not %d", got, now)
			}
			if s := quick.room.GetSeats()[0]; !s.GetBot() {
				t.Error("the browser that stopped reading still has its seat")
			}
			if quick.fulls != 1 {
				t.Errorf("the quick browser needed %d full pictures", quick.fulls)
			}
		})
		quick.leave()
	})
}

// failing saves everything until the first command or call.
type failing struct {
	*room.MemoryLog
	at int
}

func (f *failing) Append(code string, at room.Place, data []byte, whole bool) (room.Place, error) {
	if e := room.Decode(data); len(e.Commands)+e.Calls > 0 {
		f.at = e.Tick
		return room.Place{}, errors.New("the disk is full")
	}
	return f.MemoryLog.Append(code, at, data, whole)
}

func TestNothingIsShownThatWasNotSaved(t *testing.T) {
	t.Parallel()
	for name, ask := range map[string]*pb.ClientMessage{
		"command": act(pb.ActKind_ACT_KIND_USE_TOOL, "look-closer", "water", ""),
		"call":    say(pb.CallKind_CALL_KIND_LOOK_AT, "water", ""),
	} {
		t.Run(name, func(t *testing.T) { nothingUnsaved(t, ask) })
	}
}

func nothingUnsaved(t *testing.T, ask *pb.ClientMessage) {
	log := &failing{MemoryLog: room.NewMemoryLog()}
	inWorld(t, log, func(w *world) {
		t := w.t
		people := w.sixPeople(link{})
		time.Sleep(3 * time.Second)
		people[3].ask(ask)
		for _, p := range people[1:] {
			<-p.done
			if p.goodbye != room.ServerTrouble {
				t.Errorf("%s was told %q", p.name, p.goodbye)
			}
			if got := int(p.view.GetTick()); got != log.at-1 {
				t.Errorf("%s saw tick %d, but tick %d was never saved", p.name, got, log.at)
			}
			if len(p.calls) > 0 {
				t.Errorf("%s heard a call that was never saved", p.name)
			}
			if p != people[3] {
				continue
			}
			for id := range p.pending {
				if _, ok := p.answers[id]; ok {
					t.Error("the request was answered")
				}
			}
			if len(p.pending) != 1 {
				t.Errorf("%d requests wait, want 1", len(p.pending))
			}
		}
	})
}

func TestNewestConnectionWins(t *testing.T) {
	t.Parallel()
	inWorld(t, nil, func(w *world) {
		t := w.t
		first := w.person("Asha", link{}).create()
		if no := first.must(pick(pb.Role_ROLE_TIMER)); no != "" {
			t.Fatal(no)
		}
		second := w.person("Asha", link{})
		second.code, second.token = first.code, first.token
		close(first.quit) // so that it does not fight back
		second.create()
		<-first.done
		time.Sleep(time.Second)
		if no := second.must(start()); no != "" {
			t.Errorf("the new connection cannot play: %s", no)
		}
		thief := w.person("Asha", link{})
		thief.code, thief.token = first.code, strings.Repeat("A", len(first.token))
		thief.create()
		<-thief.done
		if thief.goodbye != room.NoSuchSeat {
			t.Errorf("a wrong token got %q", thief.goodbye)
		}
		second.leave()
	})
}

func TestABotPlaysForAnAbsentPlayer(t *testing.T) {
	t.Parallel()
	inWorld(t, nil, func(w *world) {
		t := w.t
		people := w.sixPeople(link{})
		planner := people[4]
		played := func() int {
			n := 0
			for _, e := range w.log.Entries() {
				for _, c := range e.Commands {
					if c.Role == rules.Planner {
						n++
					}
				}
			}
			return n
		}
		time.Sleep(30 * time.Second)
		if n := played(); n != 0 {
			t.Errorf("a bot played %d cards for somebody who is there", n)
		}
		planner.leave()
		time.Sleep(55 * time.Second)
		away := played()
		if away == 0 {
			t.Error("nobody played for the absent player")
		}
		back := w.person(planner.name, link{})
		back.code, back.token = planner.code, planner.token
		back.create()
		time.Sleep(30 * time.Second)
		if n := played(); n != away {
			t.Errorf("the bot played %d more cards after the player came back", n-away)
		}
		people[4] = back
		for _, p := range people[1:] {
			p.leave()
		}
	})
}
