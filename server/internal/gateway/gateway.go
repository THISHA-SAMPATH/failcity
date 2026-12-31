// Package gateway stands between browsers and the match server. It holds the
// limits and passes messages on. It never learns more about a match than the
// one player behind each connection may know.
package gateway

import (
	"cmp"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"sync"
	"time"

	"github.com/coder/websocket"

	pb "failcity/server/internal/failcityv1"
	"failcity/server/internal/wire"
)

// Limits are what one browser may use.
type Limits struct {
	Message     int64         // bytes in one message from a browser
	PerSecond   float64       // messages, on average
	Burst       int           // messages at once
	Connections int           // in total
	PerAddress  int           // connections, high because a campus can share one
	Silence     time.Duration // the longest time without any message
	Write       time.Duration // to take one message
	Hello       time.Duration // to say which room
	Dial        time.Duration // for a match server to answer
	Quiet       time.Duration // a match server that says nothing for longer is dead
}

// DefaultLimits are used in play.
func DefaultLimits() Limits {
	return Limits{
		Message: 4 << 10, PerSecond: 5, Burst: 10, Connections: 2000, PerAddress: 100,
		Silence: 15 * time.Second, Write: 10 * time.Second, Hello: 30 * time.Second, Dial: 1500 * time.Millisecond, Quiet: 2500 * time.Millisecond,
	}
}

// largestUpdate is far above any real update. It only stops a broken server
// from filling the memory.
const largestUpdate = 256 << 10

// Gateway accepts browsers.
type Gateway struct {
	matches []string
	client  *http.Client
	origins []string
	limits  Limits
	key     []byte

	mu    sync.Mutex
	total int
	open  map[string]int
}

// New returns a gateway for the match servers at these WebSocket addresses.
// New rooms go to the first one that answers.
// origins lists other sites whose pages may connect, besides our own.
func New(matches []string, client *http.Client, origins []string, limits Limits) *Gateway {
	key := make([]byte, sha256.Size)
	_, _ = rand.Read(key) // never fails: it stops the program instead
	return &Gateway{matches: matches, client: client, origins: origins, limits: limits, key: key, open: map[string]int{}}
}

func (g *Gateway) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	visitor := g.visitor(r.RemoteAddr)
	if !g.arrive(visitor) {
		http.Error(w, "too many connections", http.StatusTooManyRequests)
		return
	}
	defer g.depart(visitor)

	// Accept refuses pages from other sites. Otherwise any page could play as
	// whoever has it open.
	browser, err := websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: g.origins})
	if err != nil {
		return // Accept has answered already.
	}
	defer func() { _ = browser.CloseNow() }()
	browser.SetReadLimit(g.limits.Message)

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	hello, err := g.hello(ctx, browser)
	if err != nil {
		return
	}
	match, err := g.find(ctx, visitor, hello)
	if err != nil {
		slog.Warn("no match server has the room", "err", err)
		_ = browser.Close(websocket.StatusTryAgainLater, "")
		return
	}
	defer func() { _ = match.CloseNow() }()
	match.SetReadLimit(largestUpdate)
	if err := wire.Write(ctx, match, g.limits.Write, hello); err != nil {
		_ = browser.Close(websocket.StatusTryAgainLater, "")
		return
	}

	down := make(chan struct{})
	go func() {
		defer close(down)
		defer cancel()
		g.toBrowser(ctx, browser, match)
	}()
	g.toMatch(ctx, browser, match)
	cancel()
	_ = match.CloseNow()
	<-down
}

// hello reads until the browser says where it wants to go.
func (g *Gateway) hello(ctx context.Context, browser *websocket.Conn) (*pb.ClientMessage, error) {
	ctx, cancel := context.WithTimeout(ctx, g.limits.Hello)
	defer cancel()
	for {
		m := &pb.ClientMessage{}
		if err := wire.Read(ctx, browser, g.limits.Silence, m); err != nil {
			return nil, err
		}
		if m.GetStillHere() == nil && m.GetNeedPicture() == nil {
			return m, nil
		}
	}
}

var errNoRoom = errors.New("there is no such room")

// find connects to the match server for this browser.
func (g *Gateway) find(ctx context.Context, visitor string, hello *pb.ClientMessage) (*websocket.Conn, error) {
	code := cmp.Or(hello.GetJoinRoom().GetCode(), hello.GetResume().GetCode())
	code, ok := wire.CleanCode(code)
	if ok {
		c, err := g.ask(ctx, visitor, code)
		if !errors.Is(err, errNoRoom) {
			return c, err
		}
	}
	room := ""
	if hello.GetCreateRoom() != nil {
		room = wire.NewRoom
	}
	// Any server can open a room, or refuse one that does not exist.
	err := errors.New("there is no match server")
	for _, match := range g.matches {
		var c *websocket.Conn
		if c, _, err = g.dial(ctx, match, visitor, room); err == nil {
			return c, nil
		}
	}
	return nil, err
}

// ask looks for the server that has a room, at all of them at once, because a
// frozen one would not answer.
func (g *Gateway) ask(ctx context.Context, visitor, code string) (*websocket.Conn, error) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	type answer struct {
		c      *websocket.Conn
		status int
		err    error
	}
	answers := make(chan answer, len(g.matches))
	for _, match := range g.matches {
		go func() {
			c, status, err := g.dial(ctx, match, visitor, code)
			answers <- answer{c, status, err}
		}()
	}
	var unknown bool
	var away, exists error
	for i := range g.matches {
		a := <-answers
		if a.err == nil {
			go func() { // a second one with the same room has just been overtaken
				for range len(g.matches) - i - 1 {
					if a := <-answers; a.err == nil {
						_ = a.c.CloseNow()
					}
				}
			}()
			return a.c, nil
		}
		switch a.status {
		case http.StatusNotFound:
			unknown = true
		case 0: // out of reach, so another one has to know
			away = a.err
		default: // it is somewhere, or this server cannot tell
			exists = a.err
		}
	}
	switch {
	case exists != nil: // no refusal, because the browser would give up its seat
		return nil, exists
	case unknown:
		return nil, errNoRoom
	}
	return nil, away
}

func (g *Gateway) dial(ctx context.Context, match, visitor, room string) (*websocket.Conn, int, error) {
	ctx, cancel := context.WithTimeout(ctx, g.limits.Dial)
	defer cancel()
	header := http.Header{wire.VisitorHeader: {visitor}}
	if room != "" {
		header.Set(wire.RoomHeader, room)
	}
	c, res, err := websocket.Dial(ctx, match, &websocket.DialOptions{
		HTTPClient: g.client, HTTPHeader: header,
	})
	status := 0
	if res != nil {
		status = res.StatusCode
		if res.Body != nil {
			_ = res.Body.Close()
		}
	}
	return c, status, err
}

// toMatch passes on what the browser asks for. A browser that sends too fast
// is read more slowly, so it holds up nobody but itself.
func (g *Gateway) toMatch(ctx context.Context, browser, match *websocket.Conn) {
	b := newBucket(g.limits.PerSecond, g.limits.Burst)
	for {
		m := &pb.ClientMessage{}
		if err := wire.Read(ctx, browser, g.limits.Silence, m); err != nil {
			return
		}
		if wait := b.take(time.Now()); wait > 0 {
			select {
			case <-time.After(wait):
			case <-ctx.Done():
				return
			}
		}
		// Written out again, so only what we understood goes further.
		if err := wire.Write(ctx, match, g.limits.Write, m); err != nil {
			return
		}
	}
}

func (g *Gateway) toBrowser(ctx context.Context, browser, match *websocket.Conn) {
	for {
		kind, data, err := g.read(ctx, match)
		if err != nil {
			// The browser tries again unless it was told goodbye.
			_ = browser.Close(websocket.StatusTryAgainLater, "")
			return
		}
		if err := g.write(ctx, browser, kind, data); err != nil {
			return
		}
	}
}

// read waits for a server that says something every second. A frozen one would
// keep the connection open for minutes.
func (g *Gateway) read(ctx context.Context, match *websocket.Conn) (websocket.MessageType, []byte, error) {
	ctx, cancel := context.WithTimeout(ctx, g.limits.Quiet)
	defer cancel()
	return match.Read(ctx)
}

func (g *Gateway) write(ctx context.Context, c *websocket.Conn, kind websocket.MessageType, data []byte) error {
	ctx, cancel := context.WithTimeout(ctx, g.limits.Write)
	defer cancel()
	return c.Write(ctx, kind, data)
}

func (g *Gateway) arrive(visitor string) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.total >= g.limits.Connections || g.open[visitor] >= g.limits.PerAddress {
		return false
	}
	g.total++
	g.open[visitor]++
	return true
}

func (g *Gateway) depart(visitor string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.total--
	if g.open[visitor]--; g.open[visitor] == 0 {
		delete(g.open, visitor)
	}
}

// visitor turns an address into a name that only this process can link to it.
// Behind a proxy every address would be the proxy's own, so the proxy's header
// has to be read once there is one.
func (g *Gateway) visitor(remote string) string {
	host, _, err := net.SplitHostPort(remote)
	if err != nil {
		host = remote
	}
	if a, err := netip.ParseAddr(host); err == nil {
		a = a.Unmap().WithZone("")
		if a.Is6() {
			// One home has a whole /64 to pick addresses from.
			if p, err := a.Prefix(64); err == nil {
				a = p.Addr()
			}
		}
		host = a.String()
	}
	mac := hmac.New(sha256.New, g.key)
	_, _ = mac.Write([]byte(host))
	return hex.EncodeToString(mac.Sum(nil)[:16])
}

// bucket lets short bursts through and holds the average.
type bucket struct {
	rate, size, left float64
	at               time.Time
}

func newBucket(rate float64, burst int) *bucket {
	return &bucket{rate: rate, size: float64(burst), left: float64(burst), at: time.Now()}
}

// take uses one token and returns how long to wait for it.
func (b *bucket) take(now time.Time) time.Duration {
	b.left = min(b.size, b.left+now.Sub(b.at).Seconds()*b.rate)
	b.at = now
	b.left--
	if b.left >= 0 {
		return 0
	}
	return time.Duration(-b.left / b.rate * float64(time.Second))
}
