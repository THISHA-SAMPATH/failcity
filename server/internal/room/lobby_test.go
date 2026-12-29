package room_test

import (
	"encoding/json"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	pb "failcity/server/internal/failcityv1"
	"failcity/server/internal/room"
)

func settings(beginner bool, level string) *pb.ClientMessage {
	return &pb.ClientMessage{Body: &pb.ClientMessage_Settings{Settings: &pb.Settings{Beginner: beginner, BotLevel: level}}}
}

func TestLobby(t *testing.T) {
	t.Parallel()
	inWorld(t, nil, func(w *world) {
		t := w.t
		host := w.person("Asha", link{}).create()
		guest := w.person("Ben", link{}).join(strings.ToLower(host.roomCode()))
		tools := act(pb.ActKind_ACT_KIND_USE_TOOL, "restart", "water", "")
		for _, step := range []struct {
			who  *person
			ask  *pb.ClientMessage
			want string
		}{
			{host, pick(pb.Role_ROLE_FIXER), ""},
			{guest, pick(pb.Role_ROLE_FIXER), room.SeatTaken},
			{guest, pick(pb.Role(99)), room.NoSuchSeat},
			{guest, pick(pb.Role_ROLE_TIMER), ""},
			{guest, start(), room.NotHost},
			{guest, settings(true, "easy"), room.NotHost},
			{host, settings(true, "genius"), room.UnknownLevel},
			{host, settings(true, "easy"), ""},
			{host, tools, room.NotStarted},
			{host, start(), ""},
			{host, start(), room.AlreadyStarted},
			{guest, pick(pb.Role_ROLE_PLANNER), room.AlreadyStarted},
			{host, act(pb.ActKind_ACT_KIND_USE_TOOL, "rm -rf /", "water", ""), "unknown-item"},
			{host, act(pb.ActKind_ACT_KIND_USE_TOOL, "restart", "../etc", ""), "unknown-target"},
			{host, act(pb.ActKind(9), "restart", "water", ""), "unknown-item"},
			{host, act(pb.ActKind_ACT_KIND_PLAY_CARD, "slow-road", "water", "power"), "not-your-role"},
			{host, say(pb.CallKind_CALL_KIND_STRIKE, "water", ""), room.UnknownCall},
			{host, say(pb.CallKind_CALL_KIND_LOOK_AT, "water", "restart"), "unknown-item"},
			{host, say(pb.CallKind_CALL_KIND_LOOK_AT, "water", ""), ""},
			{guest, say(pb.CallKind_CALL_KIND_LOOK_AT, "water", ""), room.UnknownCall},
		} {
			if got := step.who.must(step.ask); got != step.want {
				t.Errorf("%s asked %v: %q, want %q", step.who.name, step.ask, got, step.want)
			}
		}
		host.get(func() {
			r := host.room
			if r.GetCityMode() != pb.CityMode_CITY_MODE_SIMULATED || !r.GetBeginner() || r.GetBotLevel() != "easy" ||
				r.GetHost() != "Asha" || r.GetYou() != "Asha" || r.GetSeats()[2].GetBot() || !r.GetSeats()[0].GetBot() {
				t.Errorf("the room is %v", r)
			}
		})
		for _, e := range w.log.Entries() {
			for _, c := range e.Commands {
				if strings.ContainsAny(c.Item+c.District, "/ ") {
					t.Errorf("a player's text reached the log: %v", c)
				}
			}
		}
		late := w.person("Chitra", link{}).join(host.roomCode())
		<-late.done
		if late.goodbye != room.AlreadyStarted {
			t.Errorf("a late guest got %q", late.goodbye)
		}
		host.leave()
		guest.leave()
	})
}

func TestLobbyLimits(t *testing.T) {
	t.Parallel()
	inWorld(t, nil, func(w *world) {
		t := w.t
		refused := func(p *person, want string) {
			t.Helper()
			<-p.done
			if p.goodbye != want {
				t.Errorf("%s got %q, want %q", p.name, p.goodbye, want)
			}
		}
		var hosts []*person
		for range w.limits.RoomsPerPerson {
			p := w.person("Asha", link{}).create()
			p.roomCode()
			hosts = append(hosts, p)
		}
		refused(w.person("Asha", link{}).create(), room.TooManyRooms)
		other := w.person("Ben", link{})
		other.from = "10.0.0.9:1"
		other.create()
		other.roomCode()

		code := hosts[0].roomCode()
		refused(w.person("asha", link{}).join(code), room.NicknameTaken)
		refused(w.person("A", link{}).join(code), room.BadNickname)
		var guests []*person
		for _, n := range names[2:] {
			g := w.person(n, link{}).join(code)
			g.roomCode()
			guests = append(guests, g)
		}
		refused(w.person("Seventh", link{}).join(code), room.RoomFull)

		for range w.limits.WrongCodes {
			refused(w.person("Guesser", link{}).join("ZZZZZZ"), room.NoSuchRoom)
		}
		refused(w.person("Guesser", link{}).join("ZZZZZZ"), room.TooManyTries)
		time.Sleep(time.Minute)
		refused(w.person("Guesser", link{}).join("ZZZZZZ"), room.NoSuchRoom)

		// Nobody does anything, so in the end every room closes.
		for _, p := range slices.Concat(hosts, guests, []*person{other}) {
			refused(p, room.RoomIdle)
		}
	})
}

func TestNicknames(t *testing.T) {
	t.Parallel()
	for in, want := range map[string]string{
		"Asha": "Asha", "  Big   Ben ": "Big Ben", "තිෂා": "තිෂා", "ශ්\u200dරී": "ශ්\u200dරී", "தமிழ்": "தமிழ்", "x_9.y-z": "x_9.y-z",
	} {
		if got, ok := room.CleanName(in); !ok || got != want {
			t.Errorf("%q became %q, %v", in, got, ok)
		}
	}
	for _, in := range []string{
		"", "a", " a ", "seventeen letters", "<b>x</b>", "a\u200db", "a\u202eb", "\u0301ab", "--", "a\x00b", "a\xffb", strings.Repeat("\u0301", 5000),
	} {
		if got, ok := room.CleanName(in); ok {
			t.Errorf("%q was allowed as %q", in, got)
		}
	}
}

// Every reason a player can be given needs words.
func TestEveryReasonHasWords(t *testing.T) {
	t.Parallel()
	data, err := fs.ReadFile(os.DirFS("../../../locales"), "en.json")
	if err != nil {
		t.Fatal(err)
	}
	var words map[string]string
	if err := json.Unmarshal(data, &words); err != nil {
		t.Fatal(err)
	}
	found := 0
	check := func(file string, first, last string) {
		f, err := parser.ParseFile(token.NewFileSet(), file, nil, 0)
		if err != nil {
			t.Fatal(err)
		}
		in := false
		ast.Inspect(f, func(n ast.Node) bool {
			v, ok := n.(*ast.ValueSpec)
			if !ok || len(v.Values) != 1 {
				return true
			}
			lit, ok := v.Values[0].(*ast.BasicLit)
			if !ok || lit.Kind != token.STRING {
				return true
			}
			in = in || v.Names[0].Name == first
			if in {
				id, _ := strconv.Unquote(lit.Value)
				found++
				if words["refused."+id] == "" && words["goodbye."+id] == "" {
					t.Errorf("%s has no words", id)
				}
			}
			if v.Names[0].Name == last {
				in = false
			}
			return true
		})
	}
	check("room.go", "BadNickname", "ServerTrouble")
	check("../rules/types.go", "WrongTick", "FakeUsed")
	if found != 31 {
		t.Errorf("checked %d reasons, want 31", found)
	}
}
