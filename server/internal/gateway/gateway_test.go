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
	front := httptest.NewServer(New(address(match), match.Client(), origins, limits))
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
	g := New("", nil, nil, DefaultLimits())
	same := func(a, b string) bool { return g.visitor(a) == g.visitor(b) }
	if !same("1.2.3.4:5", "1.2.3.4:6") || !same("[::ffff:1.2.3.4]:5", "1.2.3.4:6") || !same("[2001:db8::1]:5", "[2001:db8::2]:5") {
		t.Error("one visitor counts as two")
	}
	if same("1.2.3.4:5", "1.2.3.5:5") || same("[2001:db8::1]:5", "[2001:db8:0:1::1]:5") {
		t.Error("two visitors count as one")
	}
	if New("", nil, nil, DefaultLimits()).visitor("1.2.3.4:5") == g.visitor("1.2.3.4:5") {
		t.Error("the name can be worked out from the address")
	}
}
