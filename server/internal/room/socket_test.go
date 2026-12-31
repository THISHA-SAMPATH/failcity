package room_test

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	pb "failcity/server/internal/failcityv1"
	"failcity/server/internal/gateway"
	"failcity/server/internal/room"
	"failcity/server/internal/wire"
)

// The other tests use simulated time and connections in memory. This one uses
// real ones, briefly.
func TestOnARealNetwork(t *testing.T) {
	t.Parallel()
	cfg, levels := load(t)
	ctx, stop := context.WithCancel(t.Context())
	defer stop()
	hub := room.NewHub(ctx, cfg, levels, room.NewMemoryLog(), &results{}, room.DefaultLimits())
	match := httptest.NewServer(hub)
	defer match.Close()
	ws := func(s *httptest.Server) string { return "ws" + strings.TrimPrefix(s.URL, "http") }
	front := httptest.NewServer(gateway.New([]string{ws(match)}, match.Client(), nil, gateway.DefaultLimits()))
	defer front.Close()

	c, res, err := websocket.Dial(ctx, ws(front), nil)
	if err != nil {
		t.Fatal(err)
	}
	if res.Body != nil {
		_ = res.Body.Close()
	}
	defer func() { _ = c.CloseNow() }()
	for _, m := range []*pb.ClientMessage{
		{Id: 1, Body: &pb.ClientMessage_CreateRoom{CreateRoom: &pb.CreateRoom{Nickname: "Asha"}}},
		{Id: 2, Body: pick(pb.Role_ROLE_FIXER).Body},
		{Id: 3, Body: start().Body},
	} {
		if err := wire.Write(ctx, c, time.Second, m); err != nil {
			t.Fatal(err)
		}
	}
	read := func() *pb.ServerMessage {
		m := &pb.ServerMessage{}
		if err := wire.Read(t.Context(), c, 5*time.Second, m); err != nil {
			t.Fatal(err)
		}
		return m
	}
	for tick := uint32(0); tick < 10; {
		tick = max(tick, read().GetUpdate().GetView().GetTick())
	}
	stop()
	for {
		if bye := read().GetGoodbye(); bye != nil {
			if bye.GetReason() != room.ServerStopping {
				t.Errorf("told %q", bye.GetReason())
			}
			break
		}
	}
	hub.Wait()
}

// Real connections hold a lot of data on the way. A browser that stops reading
// must not find minutes of old views when it goes on.
func TestOldViewsDoNotPileUpOnTheWay(t *testing.T) {
	t.Parallel()
	cfg, levels := load(t)
	ctx, stop := context.WithCancel(t.Context())
	defer stop()
	hub := room.NewHub(ctx, cfg, levels, room.NewMemoryLog(), &results{}, room.DefaultLimits())
	match := httptest.NewServer(hub)
	defer match.Close()
	ws := func(s *httptest.Server) string { return "ws" + strings.TrimPrefix(s.URL, "http") }
	front := httptest.NewServer(gateway.New([]string{ws(match)}, match.Client(), nil, gateway.DefaultLimits()))
	defer front.Close()
	c, res, err := websocket.Dial(ctx, ws(front), nil)
	if err != nil {
		t.Fatal(err)
	}
	if res.Body != nil {
		_ = res.Body.Close()
	}
	defer func() { _ = c.CloseNow() }()
	send := func(m *pb.ClientMessage) {
		if err := wire.Write(t.Context(), c, time.Second, m); err != nil {
			t.Fatal(err)
		}
	}
	send(&pb.ClientMessage{Id: 1, Body: &pb.ClientMessage_CreateRoom{CreateRoom: &pb.CreateRoom{Nickname: "Asha"}}})
	send(&pb.ClientMessage{Id: 2, Body: start().Body})
	began := time.Now()
	for range 12 {
		time.Sleep(time.Second)
		send(stillHere(1))
	}
	now := uint32(time.Since(began) / (100 * time.Millisecond)) //nolint:gosec // Small.
	old := 0
	for tick, number := uint32(0), uint64(0); tick+5 < now; {
		m := &pb.ServerMessage{}
		if err := wire.Read(t.Context(), c, 5*time.Second, m); err != nil {
			t.Fatal(err)
		}
		if u := m.GetUpdate(); u != nil {
			if number > 0 && u.GetNumber() != number+1 {
				t.Fatalf("update %d came after %d", u.GetNumber(), number)
			}
			number = u.GetNumber()
			send(stillHere(number))
			tick = max(tick, u.GetView().GetTick())
			old++
		}
	}
	if old > 60 {
		t.Errorf("read %d old updates before the picture was current", old)
	}
	stop()
	_ = c.CloseNow()
	hub.Wait()
}
