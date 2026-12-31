package natslog_test

import (
	"context"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"failcity/server/internal/bots"
	pb "failcity/server/internal/failcityv1"
	"failcity/server/internal/room"
	"failcity/server/internal/rules"
	"failcity/server/internal/wire"
)

type nowhere struct{}

func (nowhere) Save(room.Result) error { return nil }

// A whole match server on a real log: it stops, another one starts, and the
// player goes on in the same seat.
func TestAMatchGoesOnAfterARestart(t *testing.T) {
	t.Parallel()
	s := newServer(t)
	cards, err := os.ReadFile("../../../rules/cards.yaml")
	if err != nil {
		t.Fatal(err)
	}
	cfg, err := rules.Load(cards)
	if err != nil {
		t.Fatal(err)
	}
	settings, err := os.ReadFile("../../../rules/bots.yaml")
	if err != nil {
		t.Fatal(err)
	}
	levels, err := bots.Load(settings, cfg.Guide())
	if err != nil {
		t.Fatal(err)
	}
	// play connects, asks for some things and reads up to the tick.
	play := func(until uint32, ask ...*pb.ClientMessage) (code, token string, last *pb.View) {
		ctx, stop := context.WithCancel(t.Context())
		log := s.open()
		hub := room.NewHub(ctx, cfg, levels, log, nowhere{}, room.DefaultLimits())
		if err := hub.Share(log); err != nil {
			t.Fatal(err)
		}
		web := httptest.NewServer(hub)
		defer web.Close()
		defer hub.Wait()
		defer stop()
		c, res, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(web.URL, "http"), nil)
		if err != nil {
			t.Fatal(err)
		}
		if res.Body != nil {
			_ = res.Body.Close()
		}
		defer func() { _ = c.CloseNow() }()
		for _, m := range ask {
			if err := wire.Write(ctx, c, time.Second, m); err != nil {
				t.Fatal(err)
			}
		}
		for last.GetTick() < until {
			m := &pb.ServerMessage{}
			if err := wire.Read(ctx, c, 5*time.Second, m); err != nil {
				t.Fatal(err)
			}
			if a := m.GetAnswer(); a != nil {
				t.Fatalf("refused: %s", a.GetReason())
			}
			if w := m.GetWelcome(); w != nil {
				code, token = w.GetCode(), w.GetToken()
			}
			if v := m.GetUpdate().GetView(); v.GetTick() > 0 {
				last = v
			}
		}
		return code, token, last
	}
	code, token, before := play(15,
		&pb.ClientMessage{Id: 1, Body: &pb.ClientMessage_CreateRoom{CreateRoom: &pb.CreateRoom{Nickname: "Asha"}}},
		&pb.ClientMessage{Id: 2, Body: &pb.ClientMessage_Start{Start: &pb.Start{}}},
	)
	again, same, after := play(30, &pb.ClientMessage{Id: 1, Body: &pb.ClientMessage_Resume{Resume: &pb.Resume{Code: code, Token: token}}})
	if again != code || same != token || after.GetTick() <= before.GetTick() {
		t.Errorf("room %s at tick %d became %s at tick %d", code, before.GetTick(), again, after.GetTick())
	}
}
