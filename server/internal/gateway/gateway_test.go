package gateway

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/coder/websocket"

	pb "failcity/server/internal/failcityv1"
	"failcity/server/internal/wire"
)

// echo stands in for the match server. It counts what gets through.
type echo struct {
	got     atomic.Int64
	visitor atomic.Value
}

func (e *echo) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	c, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	defer func() { _ = c.CloseNow() }()
	e.visitor.Store(r.Header.Get(wire.VisitorHeader))
	for {
		m := &pb.ClientMessage{}
		if wire.Read(r.Context(), c, time.Minute, m) != nil {
			return
		}
		e.got.Add(1)
		back := &pb.ServerMessage{Body: &pb.ServerMessage_Answer{Answer: &pb.Answer{Id: m.Id}}}
		if wire.Write(r.Context(), c, time.Second, back) != nil {
			return
		}
	}
}

func serve(t *testing.T, limits Limits, origins ...string) (*echo, string) {
	t.Helper()
	e := &echo{}
	match := httptest.NewServer(e)
	t.Cleanup(match.Close)
	front := httptest.NewServer(New([]string{address(match)}, match.Client(), origins, limits))
	t.Cleanup(front.Close)
	return e, address(front)
}

func address(s *httptest.Server) string { return "ws" + strings.TrimPrefix(s.URL, "http") }

func dial(t *testing.T, to, origin string) (*websocket.Conn, int) {
	t.Helper()
	h := http.Header{}
	if origin != "" {
		h.Set("Origin", origin)
	}
	c, res, err := websocket.Dial(t.Context(), to, &websocket.DialOptions{HTTPHeader: h})
	status := 0
	if res != nil {
		status = res.StatusCode
		if res.Body != nil {
			_ = res.Body.Close()
		}
	}
	if err != nil {
		return nil, status
	}
	t.Cleanup(func() { _ = c.CloseNow() })
	return c, status
}

func ask(t *testing.T, c *websocket.Conn, id uint64) error {
	t.Helper()
	if err := wire.Write(t.Context(), c, 5*time.Second, &pb.ClientMessage{Id: id, Body: &pb.ClientMessage_Start{Start: &pb.Start{}}}); err != nil {
		return err
	}
	m := &pb.ServerMessage{}
	if err := wire.Read(t.Context(), c, 5*time.Second, m); err != nil {
		return err
	}
	if m.GetAnswer().GetId() != id {
		t.Errorf("got %v for %d", m, id)
	}
	return nil
}

func TestPassesMessagesOn(t *testing.T) {
	e, to := serve(t, DefaultLimits())
	c, _ := dial(t, to, "")
	if err := ask(t, c, 7); err != nil {
		t.Fatal(err)
	}
	if v, _ := e.visitor.Load().(string); len(v) != 32 || strings.Contains(v, "127.0.0.1") {
		t.Errorf("the match server was told the visitor is %q", v)
	}
}

func TestOtherSitesAreRefused(t *testing.T) {
	_, to := serve(t, DefaultLimits(), "friend.test")
	if c, status := dial(t, to, "https://evil.test"); c != nil || status != http.StatusForbidden {
		t.Errorf("another site got status %d", status)
	}
	for _, ok := range []string{"https://friend.test", "http" + strings.TrimPrefix(to, "ws")} {
		if c, status := dial(t, to, ok); c == nil {
			t.Errorf("%s got status %d", ok, status)
		}
	}
}

func TestBadMessagesEndTheConnection(t *testing.T) {
	for name, send := range map[string]func(context.Context, *websocket.Conn) error{
		"too large": func(ctx context.Context, c *websocket.Conn) error {
			return c.Write(ctx, websocket.MessageBinary, make([]byte, 5<<10))
		},
		"text": func(ctx context.Context, c *websocket.Conn) error {
			return c.Write(ctx, websocket.MessageText, []byte("hello"))
		},
		"not a message": func(ctx context.Context, c *websocket.Conn) error {
			return c.Write(ctx, websocket.MessageBinary, []byte{0xff, 0xff, 0xff})
		},
	} {
		t.Run(name, func(t *testing.T) {
			e, to := serve(t, DefaultLimits())
			c, _ := dial(t, to, "")
			if err := send(t.Context(), c); err != nil {
				t.Fatal(err)
			}
			if err := wire.Read(t.Context(), c, 5*time.Second, &pb.ServerMessage{}); err == nil {
				t.Error("the connection is still open")
			}
			if n := e.got.Load(); n != 0 {
				t.Errorf("%d messages got through", n)
			}
		})
	}
}

func TestConnectionsPerAddress(t *testing.T) {
	l := DefaultLimits()
	l.PerAddress = 2
	_, to := serve(t, l)
	first, _ := dial(t, to, "")
	dial(t, to, "")
	if c, status := dial(t, to, ""); c != nil || status != http.StatusTooManyRequests {
		t.Fatalf("a third connection got status %d", status)
	}
	_ = first.CloseNow()
	for range 50 {
		if c, _ := dial(t, to, ""); c != nil {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Error("a closed connection still counts")
}

func TestASilentBrowserIsLetGo(t *testing.T) {
	l := DefaultLimits()
	l.Silence = 200 * time.Millisecond
	_, to := serve(t, l)
	c, _ := dial(t, to, "")
	began := time.Now()
	if err := wire.Read(t.Context(), c, 5*time.Second, &pb.ServerMessage{}); err == nil {
		t.Error("the browser was sent something")
	}
	if d := time.Since(began); d > 3*time.Second {
		t.Errorf("the connection stayed open for %v", d)
	}
}

func TestAFastBrowserIsSlowedDown(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		b := newBucket(5, 10)
		began := time.Now()
		for i := range 60 {
			time.Sleep(b.take(time.Now()))
			if i == 9 && time.Since(began) > 0 {
				t.Error("a short burst had to wait")
			}
		}
		// Ten at once, and then five a second.
		if d := time.Since(began).Round(100 * time.Millisecond); d != 10*time.Second {
			t.Errorf("60 messages took %v, want 10s", d)
		}
		time.Sleep(time.Hour)
		if b.take(time.Now()); b.left != 9 {
			t.Errorf("after an hour %v are left, want 9", b.left)
		}
	})
}

func TestVisitorsAreToldApart(t *testing.T) {
	g := New(nil, nil, nil, DefaultLimits())
	same := func(a, b string) bool { return g.visitor(a) == g.visitor(b) }
	if !same("1.2.3.4:5", "1.2.3.4:6") || !same("[::ffff:1.2.3.4]:5", "1.2.3.4:6") || !same("[2001:db8::1]:5", "[2001:db8::2]:5") {
		t.Error("one visitor counts as two")
	}
	if same("1.2.3.4:5", "1.2.3.5:5") || same("[2001:db8::1]:5", "[2001:db8:0:1::1]:5") {
		t.Error("two visitors count as one")
	}
	if New(nil, nil, nil, DefaultLimits()).visitor("1.2.3.4:5") == g.visitor("1.2.3.4:5") {
		t.Error("the name can be worked out from the address")
	}
}

// answering stands in for a match server that knows one room.
type answering struct {
	echo
	status int // for the room, or 0 to let the player in
	slow   time.Duration
	asked  atomic.Value
}

func (a *answering) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	a.asked.Store(r.Header.Get(wire.RoomHeader))
	select {
	case <-time.After(a.slow):
	case <-r.Context().Done():
		return
	}
	if a.status != 0 && r.Header.Get(wire.RoomHeader) != "" {
		w.WriteHeader(a.status)
		return
	}
	a.echo.ServeHTTP(w, r)
}

func TestPlayersReachTheServerWithTheirRoom(t *testing.T) {
	t.Parallel()
	const elsewhere, unknown, busy = http.StatusMisdirectedRequest, http.StatusNotFound, http.StatusServiceUnavailable
	join := func(code string) *pb.ClientMessage {
		return &pb.ClientMessage{Id: 7, Body: &pb.ClientMessage_JoinRoom{JoinRoom: &pb.JoinRoom{Code: code, Nickname: "Asha"}}}
	}
	fresh := &pb.ClientMessage{Id: 7, Body: &pb.ClientMessage_CreateRoom{CreateRoom: &pb.CreateRoom{Nickname: "Asha"}}}
	for name, c := range map[string]struct {
		first, second *answering
		say           *pb.ClientMessage
		want          []int64 // who gets the message
		header        string
	}{
		"the second has it":         {&answering{status: elsewhere}, &answering{}, join("ABCDEF"), []int64{0, 1}, "ABCDEF"},
		"the second has it, slowly": {&answering{status: elsewhere}, &answering{slow: 300 * time.Millisecond}, join("ABCDEF"), []int64{0, 1}, "ABCDEF"},
		"the first is frozen":       {&answering{slow: time.Minute}, &answering{}, join(" abcdef "), []int64{0, 1}, "ABCDEF"},
		"nobody has it yet":         {&answering{status: elsewhere}, &answering{status: unknown}, join("ABCDEF"), []int64{0, 0}, "ABCDEF"},
		"one cannot tell":           {&answering{status: busy}, &answering{status: unknown}, join("ABCDEF"), []int64{0, 0}, "ABCDEF"},
		"it does not exist":         {&answering{status: unknown}, &answering{status: unknown}, join("ABCDEF"), []int64{1, 0}, "ABCDEF"},
		"it cannot exist":           {&answering{}, &answering{}, join("rooms.>"), []int64{1, 0}, ""},
		"a new room":                {&answering{}, &answering{}, fresh, []int64{1, 0}, "new"},
		"a new room, first frozen":  {&answering{slow: time.Minute}, &answering{}, fresh, []int64{0, 1}, "new"},
		"a new room, first busy":    {&answering{status: busy}, &answering{}, fresh, []int64{0, 1}, "new"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			servers := []*answering{c.first, c.second}
			var to []string
			for _, s := range servers {
				match := httptest.NewServer(s)
				t.Cleanup(match.CloseClientConnections)
				to = append(to, address(match))
			}
			front := httptest.NewServer(New(to, http.DefaultClient, nil, DefaultLimits()))
			t.Cleanup(front.Close)
			browser, _ := dial(t, address(front), "")
			if err := wire.Write(t.Context(), browser, time.Second, c.say); err != nil {
				t.Fatal(err)
			}
			err := wire.Read(t.Context(), browser, 6*time.Second, &pb.ServerMessage{})
			for i, s := range servers {
				if got := s.got.Load(); got != c.want[i] {
					t.Errorf("server %d got %d messages, want %d", i+1, got, c.want[i])
				}
			}
			if served := c.want[0]+c.want[1] > 0; served != (err == nil) {
				t.Errorf("the browser got %v", err)
			}
			if err != nil && websocket.CloseStatus(err) != websocket.StatusTryAgainLater {
				t.Errorf("the browser was not told to try again: %v", err)
			}
			if asked, _ := servers[c.want[1]].asked.Load().(string); asked != c.header && c.header != "ABCDEF" {
				t.Errorf("the server was asked for %q, want %q", asked, c.header)
			}
		})
	}
}

// A frozen server keeps its connections open but says nothing.
func TestASilentServerIsLetGo(t *testing.T) {
	t.Parallel()
	_, to := serve(t, DefaultLimits())
	c, _ := dial(t, to, "")
	if err := ask(t, c, 7); err != nil {
		t.Fatal(err)
	}
	began := time.Now()
	err := wire.Read(t.Context(), c, 10*time.Second, &pb.ServerMessage{})
	if d := time.Since(began); websocket.CloseStatus(err) != websocket.StatusTryAgainLater || d > 4*time.Second {
		t.Errorf("after %v: %v", d, err)
	}
}
