package room

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"

	"failcity/server/internal/bots"
	pb "failcity/server/internal/failcityv1"
	"failcity/server/internal/rules"
	"failcity/server/internal/wire"
)

// Limits keep one visitor or one forgotten room from using up the server.
type Limits struct {
	Rooms          int           // in total
	RoomsPerPerson int           // open at once for one visitor
	WrongCodes     int           // for one visitor in a minute
	JoinWithin     time.Duration // to create, join or resume
	Silence        time.Duration // the longest time without any message
	Write          time.Duration // to take one message
	Away           time.Duration // a lost player's seat is kept this long
	LobbyIdle      time.Duration
	AfterMatch     time.Duration // the result stays up this long
	Pulse          time.Duration
}

// DefaultLimits are used in play.
func DefaultLimits() Limits {
	return Limits{
		Rooms: 200, RoomsPerPerson: 5, WrongCodes: 20,
		JoinWithin: 30 * time.Second, Silence: 20 * time.Second, Write: 10 * time.Second,
		Away: 60 * time.Second, LobbyIdle: 10 * time.Minute, AfterMatch: 5 * time.Minute,
		Pulse: time.Second,
	}
}

const (
	largestRequest = 4 << 10
	guessWindow    = time.Minute
)

// Hub holds every room on this server.
type Hub struct {
	ctx      context.Context //nolint:containedctx // Rooms outlive the request that opens them.
	cfg      rules.Config
	guide    rules.Guide
	levels   []bots.Level
	log      Log
	limits   Limits
	results  Results
	rulebook *pb.Rulebook
	cards    string // identifies the rules that saved matches need
	tick     time.Duration
	seed     func() uint64

	attacks, tools, districts map[string]bool

	busy   sync.WaitGroup
	keeper *keeper // nil if no other server can reach the log
	die    func()  // kills this server for the Storm, nil if there is none

	mu      sync.Mutex
	rooms   map[string]*room
	opened  map[string]int
	guesses map[string]tries
}

type tries struct {
	count int
	since time.Time
}

// NewHub returns a server without rooms. All rooms close when ctx ends.
func NewHub(ctx context.Context, cfg rules.Config, levels []bots.Level, log Log, results Results, limits Limits) *Hub {
	g := cfg.Guide()
	h := &Hub{
		ctx: ctx, cfg: cfg, guide: g, levels: levels, log: log, results: results, limits: limits,
		tick: time.Second / time.Duration(g.TicksPerSecond), seed: newSeed,
		attacks: map[string]bool{}, tools: map[string]bool{}, districts: map[string]bool{},
		rooms: map[string]*room{}, opened: map[string]int{}, guesses: map[string]tries{},
	}
	for _, a := range g.Attacks {
		h.attacks[a.ID] = true
	}
	for _, t := range g.Tools {
		h.tools[t.ID] = true
	}
	for _, d := range g.Districts {
		h.districts[d.ID] = true
	}
	ids := make([]string, 0, len(levels))
	for _, l := range levels {
		ids = append(ids, l.ID)
	}
	h.rulebook, h.cards = rulebook(g, ids), cfg.Fingerprint()
	return h
}

// Wait blocks until every room and connection has ended.
func (h *Hub) Wait() {
	h.busy.Wait()
	if h.keeper != nil {
		h.keeper.signs.Leave(h.keeper.name) // the others need not wait for our silence
	}
}

// name is how the log knows this server.
func (h *Hub) name() string {
	if h.keeper == nil {
		return ""
	}
	return h.keeper.name
}

func (h *Hub) level(id string) bots.Level {
	i := slices.IndexFunc(h.levels, func(l bots.Level) bool { return l.ID == id })
	return h.levels[max(i, 0)]
}

func (h *Hub) hasLevel(id string) bool {
	return slices.ContainsFunc(h.levels, func(l bots.Level) bool { return l.ID == id })
}

func (h *Hub) defaultLevel() string { return h.level("normal").ID }

// open starts a room, or says why it cannot.
func (h *Hub) open(visitor string) (*room, string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if len(h.rooms) >= h.limits.Rooms {
		return nil, ServerFull
	}
	if h.opened[visitor] >= h.limits.RoomsPerPerson {
		return nil, TooManyRooms
	}
	code := newCode()
	for h.rooms[code] != nil {
		code = newCode()
	}
	r := newRoom(h, code)
	h.run(r, visitor)
	return r, ""
}

// run starts a room and counts it. The caller holds the lock.
func (h *Hub) run(r *room, visitor string) {
	h.rooms[r.code] = r
	h.opened[visitor]++
	h.busy.Go(func() {
		r.run()
		h.mu.Lock()
		defer h.mu.Unlock()
		delete(h.rooms, r.code)
		if h.opened[visitor]--; h.opened[visitor] == 0 {
			delete(h.opened, visitor)
		}
	})
}

func (h *Hub) find(code string) *room {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.rooms[strings.ToUpper(strings.TrimSpace(code))]
}

// mayGuess leaves out the wrong codes that were counted for this very attempt.
func (h *Hub) mayGuess(visitor string, thisTime int) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	t := h.guesses[visitor]
	return t.count-thisTime < h.limits.WrongCodes || time.Since(t.since) >= guessWindow
}

func (h *Hub) wrongGuess(visitor string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	const many = 1000
	if len(h.guesses) >= many {
		for v, t := range h.guesses {
			if time.Since(t.since) >= guessWindow {
				delete(h.guesses, v)
			}
		}
	}
	t := h.guesses[visitor]
	if time.Since(t.since) >= guessWindow {
		t = tries{since: time.Now()}
	}
	t.count++
	h.guesses[visitor] = t
}

// place is a player's connection to a room.
type place struct {
	room       *room
	player     *player
	connection int
}

// ServeHTTP takes one player's connection, passed on by the gateway.
func (h *Hub) ServeHTTP(w http.ResponseWriter, req *http.Request) {
	if code := req.Header.Get(wire.RoomHeader); code != "" {
		if status := h.has(code, req.Header.Get(wire.VisitorHeader)); status != 0 {
			w.WriteHeader(status)
			return
		}
	}
	c, err := websocket.Accept(w, req, nil)
	if err != nil {
		return // Accept has answered already.
	}
	defer func() { _ = c.CloseNow() }()
	h.busy.Add(1)
	defer h.busy.Done()
	c.SetReadLimit(largestRequest)

	ctx, cancel := context.WithCancel(req.Context())
	defer cancel()
	at, err := h.enter(ctx, cancel, c, req.Header.Get(wire.VisitorHeader))
	if err != nil {
		return
	}
	sending := make(chan struct{})
	go func() {
		defer close(sending)
		defer cancel()
		h.send(ctx, c, at.player.box)
	}()
	for {
		m := &pb.ClientMessage{}
		if err := wire.Read(ctx, c, h.limits.Silence, m); err != nil {
			break
		}
		if !at.room.do(func() { at.room.handle(at.player, at.connection, m) }) {
			break
		}
	}
	at.room.do(func() { at.room.disconnect(at.player, at.connection) })
	// A room that closes still has a goodbye to send.
	if at.room.isGone() {
		<-sending
	}
	cancel()
	<-sending
}

// hasLeft reports whether the room has gone to another server.
func (r *room) hasLeft() bool { return r.isGone() && r.left }

func (r *room) isGone() bool {
	select {
	case <-r.gone:
		return true
	default:
		return false
	}
}

// has answers a gateway that asks for a room, with 0 for yes.
func (h *Hub) has(code, visitor string) int {
	switch {
	case h.trust() == 0:
		return http.StatusServiceUnavailable
	case code == wire.NewRoom || h.find(code) != nil:
		return 0
	case !h.mayGuess(visitor, 0), h.where(code) == NoSuchRoom:
		// Every server counts, because the gateway asks them all. Otherwise the
		// rooms of the others could be guessed without a limit.
		h.wrongGuess(visitor)
		return http.StatusNotFound
	}
	return http.StatusMisdirectedRequest
}

// elsewhere is not for the players. Their connection ends without an answer,
// and they come back until the room has an owner again.
const elsewhere = "elsewhere"

var (
	errElsewhere = errors.New("the room is on another server")
	errTooSlow   = errors.New("did not join in time")
	errStopping  = errors.New("the server is stopping")
)

// enter reads until the visitor has a place in a room.
func (h *Hub) enter(ctx context.Context, cut context.CancelFunc, c *websocket.Conn, visitor string) (place, error) {
	deadline := time.Now().Add(h.limits.JoinWithin)
	for {
		left := time.Until(deadline)
		if left <= 0 {
			return place{}, errTooSlow
		}
		m := &pb.ClientMessage{}
		if err := wire.Read(ctx, c, min(left, h.limits.Silence), m); err != nil {
			return place{}, err
		}
		if m.GetStillHere() != nil || m.GetNeedPicture() != nil {
			continue
		}
		at, reason := h.tryEnter(cut, m, visitor)
		if reason == "" {
			return at, nil
		}
		if reason == elsewhere {
			return place{}, errElsewhere
		}
		if h.ctx.Err() != nil {
			return place{}, errStopping // the next server may know the room
		}
		no := &pb.ServerMessage{Body: &pb.ServerMessage_Answer{Answer: &pb.Answer{Id: m.Id, Reason: reason}}}
		if err := wire.Write(ctx, c, h.limits.Write, no); err != nil {
			return place{}, err
		}
	}
}

func (h *Hub) tryEnter(cut context.CancelFunc, m *pb.ClientMessage, visitor string) (place, string) {
	switch b := m.Body.(type) {
	case *pb.ClientMessage_CreateRoom:
		name, ok := cleanName(b.CreateRoom.GetNickname())
		if !ok {
			return place{}, BadNickname
		}
		r, reason := h.open(visitor)
		if reason != "" {
			return place{}, reason
		}
		return r.join(cut, func() (*player, string) { return r.admit(name, m.Id) })
	case *pb.ClientMessage_JoinRoom:
		name, ok := cleanName(b.JoinRoom.GetNickname())
		if !ok {
			return place{}, BadNickname
		}
		return h.guess(visitor, b.JoinRoom.GetCode(), NoSuchRoom, func(r *room) (place, string) {
			return r.join(cut, func() (*player, string) { return r.admit(name, m.Id) })
		})
	case *pb.ClientMessage_Resume:
		return h.guess(visitor, b.Resume.GetCode(), NoSuchSeat, func(r *room) (place, string) {
			return r.join(cut, func() (*player, string) {
				if p := r.byToken(b.Resume.GetToken()); p != nil {
					return p, ""
				}
				return nil, NoSuchSeat
			})
		})
	}
	return place{}, JoinFirst
}

// guess looks up a room for try and counts the wrong attempts. wrong is the
// one reason that means the visitor may be guessing.
func (h *Hub) guess(visitor, code, wrong string, try func(*room) (place, string)) (place, string) {
	r := h.find(code)
	counted := 0
	if _, ok := wire.CleanCode(code); ok && r == nil {
		counted = 1 // when the gateway asked for the room
	}
	if !h.mayGuess(visitor, counted) {
		return place{}, TooManyTries
	}
	at, reason := place{}, wrong
	if r != nil {
		at, reason = try(r)
		if reason == RoomClosed {
			reason = wrong
		}
	} else if h.where(code) == elsewhere {
		reason = elsewhere
	}
	if reason == wrong && counted == 0 {
		h.wrongGuess(visitor)
	}
	return at, reason
}

// join finds the player with get and connects them.
func (r *room) join(cut context.CancelFunc, get func() (*player, string)) (place, string) {
	at, reason := place{room: r}, ""
	ok := r.do(func() {
		if at.player, reason = get(); reason == "" {
			at.connection = r.connect(at.player, cut)
		}
	})
	if reason == ServerTrouble {
		<-r.gone // the room has just ended, and only then it is clear how
	}
	if r.hasLeft() {
		return place{}, elsewhere
	}
	if !ok {
		return place{}, RoomClosed
	}
	return at, reason
}

// send writes whatever the box holds, as fast as this browser can take it.
func (h *Hub) send(ctx context.Context, c *websocket.Conn, b *box) {
	pulse := time.NewTicker(h.limits.Pulse)
	defer pulse.Stop()
	for {
		m, final := b.next()
		if m == nil {
			select {
			case <-b.wake:
				continue
			case <-pulse.C:
				m = b.pulse()
			case <-ctx.Done():
				return
			}
		}
		if err := wire.Write(ctx, c, h.limits.Write, m); err != nil {
			return
		}
		if final {
			_ = c.Close(websocket.StatusNormalClosure, "")
			return
		}
	}
}
