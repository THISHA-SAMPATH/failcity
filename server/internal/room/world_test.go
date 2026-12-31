package room_test

import (
	"context"
	"io/fs"
	"math/rand/v2"
	"net"
	"net/http"
	"os"
	"slices"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/coder/websocket"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"

	"failcity/server/internal/bots"
	pb "failcity/server/internal/failcityv1"
	"failcity/server/internal/gateway"
	"failcity/server/internal/room"
	"failcity/server/internal/rules"
)

func load(t testing.TB) (rules.Config, []bots.Level) {
	t.Helper()
	files := os.DirFS("../../../rules")
	cards, err := fs.ReadFile(files, "cards.yaml")
	if err != nil {
		t.Fatal(err)
	}
	cfg, err := rules.Load(cards)
	if err != nil {
		t.Fatal(err)
	}
	settings, err := fs.ReadFile(files, "bots.yaml")
	if err != nil {
		t.Fatal(err)
	}
	levels, err := bots.Load(settings, cfg.Guide())
	if err != nil {
		t.Fatal(err)
	}
	return cfg, levels
}

// pipes is a listener for connections in memory. They hold nothing back, so a
// reader that stops blocks its writer at once.
type pipes struct {
	ice   atomic.Pointer[chan struct{}] // while the server is frozen
	mu    sync.Mutex
	open  []net.Conn // the far ends
	conns chan net.Conn
	done  chan struct{}
	once  sync.Once
}

func newPipes() *pipes { return &pipes{conns: make(chan net.Conn), done: make(chan struct{})} }

type addressed struct {
	net.Conn
	from string
	at   *pipes
}

func (a addressed) Read(b []byte) (int, error)  { a.at.wait(); return a.Conn.Read(b) }
func (a addressed) Write(b []byte) (int, error) { a.at.wait(); return a.Conn.Write(b) }

func (p *pipes) wait() {
	if ice := p.ice.Load(); ice != nil {
		<-*ice
	}
}

func (a addressed) RemoteAddr() net.Addr { return address(a.from) }

type address string

func (address) Network() string  { return "tcp" }
func (a address) String() string { return string(a) }

func (p *pipes) Accept() (net.Conn, error) {
	select {
	case c := <-p.conns:
		return c, nil
	case <-p.done:
		return nil, net.ErrClosed
	}
}
func (p *pipes) Close() error   { p.once.Do(func() { close(p.done) }); return nil }
func (p *pipes) Addr() net.Addr { return address("server") }

// cut ends every connection at once, like a server that is gone.
func (p *pipes) cut() {
	p.mu.Lock()
	defer p.mu.Unlock()
	for _, c := range p.open {
		_ = c.Close()
	}
	p.open = nil
}

func (p *pipes) client(from string) *http.Client {
	return clientOf(from, map[string]*pipes{"": p})
}

// clientOf reaches each server under its own name. The name "" stands for all.
func clientOf(from string, hosts map[string]*pipes) *http.Client {
	return &http.Client{Transport: &http.Transport{
		DisableKeepAlives: true,
		DialContext: func(ctx context.Context, _, addr string) (net.Conn, error) {
			p := hosts[addr]
			if p == nil {
				p = hosts[""]
			}
			near, far := net.Pipe()
			p.mu.Lock()
			p.open = append(p.open, far)
			p.mu.Unlock()
			select {
			case p.conns <- addressed{far, from, p}:
				return near, nil
			case <-p.done:
				return nil, net.ErrClosed
			case <-ctx.Done():
				return nil, ctx.Err()
			}
		},
	}}
}

// results keeps them in memory.
type results struct {
	mu   sync.Mutex
	list []room.Result
}

func (r *results) Save(x room.Result) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.list = append(r.list, x)
	return nil
}

func (r *results) all() []room.Result {
	r.mu.Lock()
	defer r.mu.Unlock()
	return slices.Clone(r.list)
}

// world is a gateway and a match server, joined as they are in real use.
type world struct {
	t      *testing.T
	hub    *room.Hub
	log    *room.MemoryLog
	saved  *results
	front  *pipes
	cfg    rules.Config
	limits room.Limits
	levels []bots.Level
	back   *pipes
	now    atomic.Pointer[room.Hub] // the match server that answers, or nil while it is down
	stop   context.CancelFunc
	// Only for a log that lasts.
	mortal *mortal
	end    chan struct{}
	bury   []func() // ends the servers that died
	calm   func()   // ends the crashes once the match is over
	// Only for two servers.
	sites   []*site
	beats   *beats
	offline atomic.Bool // nobody reaches the log
	code    atomic.Value
	storms  *atomic.Int32 // counts them, nil if they are not allowed
}

// inWorld runs f on simulated time, so a ten-minute match takes seconds.
func inWorld(t *testing.T, log room.Log, f func(w *world)) {
	t.Helper()
	cfg, levels := load(t)
	synctest.Test(t, func(t *testing.T) {
		ctx, stop := context.WithCancel(t.Context())
		memory := room.NewMemoryLog()
		if log == nil {
			log = memory
		}
		limits := room.DefaultLimits()
		saved := &results{}
		hub := room.NewHub(ctx, cfg, levels, log, saved, limits)
		hub.SetSeed(7)
		back, front := newPipes(), newPipes()
		w := &world{t: t, hub: hub, log: memory, saved: saved, front: front, cfg: cfg, limits: limits, levels: levels, back: back, stop: stop}
		w.now.Store(hub)
		inner := &http.Server{ReadHeaderTimeout: time.Second, Handler: http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
			if h := w.now.Load(); h != nil {
				h.ServeHTTP(rw, r)
				return
			}
			rw.WriteHeader(http.StatusBadGateway)
		})}
		outer := &http.Server{
			Handler:           gateway.New([]string{"ws://match/play"}, back.client("gateway:1"), nil, gateway.DefaultLimits()),
			ReadHeaderTimeout: time.Second,
		}
		go func() { _ = inner.Serve(back) }()
		go func() { _ = outer.Serve(front) }()
		f(w)
		w.stop()
		w.hub.Wait()
		_ = outer.Close()
		_ = inner.Close()
	})
}

// link is a bad network. It loses, delays, repeats and cuts.
type link struct {
	loss   float64
	delay  time.Duration
	repeat float64
	cutIn  time.Duration // on average, zero for never
}

// person is a browser: it keeps the picture, asks again when something is
// missing, and repeats a request until it is answered.
type person struct {
	w    *world
	name string
	from string
	link link
	dice *rand.Rand
	act  func(p *person) *pb.ClientMessage // what to ask for next, if anything

	quit chan struct{}
	done chan struct{}

	mu       sync.Mutex
	conn     *websocket.Conn
	raw      [][]byte // all that arrived, before the bad network took any
	code     string
	token    string
	number   uint64
	room     *pb.Room
	view     *pb.View
	calls    []*pb.HeardCall
	nextID   uint64
	pending  map[uint64]*pb.ClientMessage
	answers  map[uint64]string
	acts     map[uint64]bool // which requests were commands
	updates  int
	fulls    int
	cuts     int
	goodbye  string
	back     int // the furthest that the clock ever went back, in ticks
	seenAt   time.Time
	askedAt  time.Time
	greeting *pb.ClientMessage
}

func (w *world) person(name string, l link) *person {
	p := &person{
		w: w, name: name, from: "10.0.0.1:1", link: l,
		dice: rand.New(rand.NewPCG(uint64(len(name)), uint64(name[0]))), //nolint:gosec // Play that can be repeated.
		quit: make(chan struct{}), done: make(chan struct{}),
		pending: map[uint64]*pb.ClientMessage{}, answers: map[uint64]string{}, acts: map[uint64]bool{},
	}
	return p
}

func (p *person) create() *person {
	p.nextID = 1
	p.greeting = &pb.ClientMessage{Id: 1, Body: &pb.ClientMessage_CreateRoom{CreateRoom: &pb.CreateRoom{Nickname: p.name}}}
	go p.live()
	return p
}

func (p *person) join(code string) *person {
	p.nextID = 1
	p.greeting = &pb.ClientMessage{Id: 1, Body: &pb.ClientMessage_JoinRoom{JoinRoom: &pb.JoinRoom{Code: code, Nickname: p.name}}}
	go p.live()
	return p
}

func (p *person) leave() {
	close(p.quit)
	<-p.done
}

// ask sends a request until it is answered.
func (p *person) ask(m *pb.ClientMessage) uint64 {
	p.mu.Lock()
	p.nextID++
	id := p.nextID
	m.Id = id
	p.pending[id] = m
	if m.GetAct() != nil {
		p.acts[id] = true
	}
	p.mu.Unlock()
	return id
}

// must asks and waits for the answer.
func (p *person) must(m *pb.ClientMessage) string {
	id := p.ask(m)
	for range 600 {
		time.Sleep(100 * time.Millisecond)
		p.mu.Lock()
		reason, ok := p.answers[id]
		p.mu.Unlock()
		if ok {
			return reason
		}
	}
	p.w.t.Errorf("%s got no answer to %v", p.name, m)
	return "no answer"
}

func (p *person) get(f func()) {
	p.mu.Lock()
	defer p.mu.Unlock()
	f()
}

func (p *person) live() {
	defer close(p.done)
	for {
		p.connected()
		p.mu.Lock()
		over := p.goodbye != ""
		p.mu.Unlock()
		if over {
			return
		}
		select {
		case <-p.quit:
			return
		case <-time.After(time.Second):
		}
	}
}

type parcel struct {
	at   time.Time
	data []byte
}

// carry delivers parcels late but in order.
func (p *person) carry(ctx context.Context, in <-chan parcel, out func([]byte)) {
	for {
		select {
		case <-ctx.Done():
			return
		case x := <-in:
			select {
			case <-time.After(time.Until(x.at)):
				out(x.data)
			case <-ctx.Done():
				return
			}
		}
	}
}

func (p *person) connected() {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	conn, res, err := websocket.Dial(ctx, "ws://gateway/play", &websocket.DialOptions{HTTPClient: p.w.front.client(p.from)})
	if res != nil && res.Body != nil {
		_ = res.Body.Close()
	}
	if err != nil {
		return
	}
	defer func() { _ = conn.CloseNow() }()
	conn.SetReadLimit(1 << 20)
	p.get(func() { p.conn, p.number = conn, 0 }) // a new server counts from the start again

	var all sync.WaitGroup
	defer all.Wait()
	defer cancel()
	up, down := make(chan parcel, 4096), make(chan parcel, 4096)
	arrived := make(chan []byte, 4096)
	all.Go(func() {
		p.carry(ctx, up, func(b []byte) { _ = conn.Write(ctx, websocket.MessageBinary, b) })
	})
	all.Go(func() { p.carry(ctx, down, func(b []byte) { arrived <- b }) })
	all.Go(func() {
		defer cancel()
		// Close the late mail only after it has been delivered. A browser hands
		// over the last message before it says that the connection closed.
		defer time.Sleep(p.link.delay + time.Millisecond)
		for {
			_, data, err := conn.Read(ctx)
			if err != nil {
				return
			}
			p.get(func() { p.raw = append(p.raw, data) })
			if p.dice2() >= p.link.loss {
				down <- parcel{time.Now().Add(p.link.delay), data}
			}
		}
	})
	send := func(m *pb.ClientMessage) {
		data, err := proto.Marshal(m)
		if err != nil {
			p.w.t.Error(err)
			return
		}
		times := 1
		if p.dice.Float64() < p.link.repeat {
			times = 2
		}
		for range times {
			if p.dice.Float64() >= p.link.loss {
				up <- parcel{time.Now().Add(p.link.delay), data}
			}
		}
	}

	hello := p.greeting
	p.get(func() {
		if p.token != "" {
			hello = &pb.ClientMessage{Id: 1, Body: &pb.ClientMessage_Resume{Resume: &pb.Resume{Code: p.code, Token: p.token}}}
		}
	})
	send(hello)
	welcomed := false
	ticker := time.NewTicker(100 * time.Millisecond)
	defer ticker.Stop()
	for n := 1; ; n++ {
		select {
		case <-ctx.Done():
			return
		case <-p.quit:
			return
		case data := <-arrived:
			m := &pb.ServerMessage{}
			if err := proto.Unmarshal(data, m); err != nil {
				p.w.t.Error(err)
				return
			}
			if m.GetWelcome() != nil {
				welcomed = true
			}
			if m.GetAnswer() != nil {
				p.receive(m)
				return
			}
			if p.receive(m) {
				send(&pb.ClientMessage{Body: &pb.ClientMessage_NeedPicture{NeedPicture: &pb.NeedPicture{}}})
			}
			n--
			continue
		case <-ticker.C:
		}
		if p.link.cutIn > 0 && p.dice.Float64() < 0.1/p.link.cutIn.Seconds() {
			p.get(func() { p.cuts++ })
			return
		}
		if n%10 == 0 {
			var number uint64
			p.get(func() { number = p.number })
			send(stillHere(number))
		}
		if !welcomed {
			if n%10 == 0 {
				send(hello)
			}
			continue
		}
		var next func(*person) *pb.ClientMessage
		p.get(func() { next = p.act })
		if next != nil {
			if m := next(p); m != nil {
				id := p.ask(m)
				p.get(func() { m = p.pending[id] })
				send(m)
			}
		}
		if n%10 == 0 {
			var again []*pb.ClientMessage
			p.get(func() {
				for id := uint64(1); id <= p.nextID; id++ {
					if m := p.pending[id]; m != nil && len(again) < 3 {
						again = append(again, m)
					}
				}
			})
			for _, m := range again {
				send(m)
			}
		}
	}
}

// dice2 is for the reading goroutine, which must not share dice.
func (p *person) dice2() float64 { return rand.Float64() } //nolint:gosec // Only decides what gets lost.

// receive reports whether something was missed.
func (p *person) receive(m *pb.ServerMessage) (missed bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	before := p.view.GetTick()
	defer func() { p.back = max(p.back, int(before)-int(p.view.GetTick())) }()
	switch b := m.Body.(type) {
	case *pb.ServerMessage_Welcome:
		p.code, p.token = b.Welcome.GetCode(), b.Welcome.GetToken()
		p.nextID = max(p.nextID, b.Welcome.GetLastId())
	case *pb.ServerMessage_Answer:
		p.answers[b.Answer.GetId()] = b.Answer.GetReason()
		p.goodbye = b.Answer.GetReason()
	case *pb.ServerMessage_Goodbye:
		p.goodbye = b.Goodbye.GetReason()
	case *pb.ServerMessage_Pulse:
		missed = b.Pulse.GetNumber() > p.number
	case *pb.ServerMessage_Update:
		u := b.Update
		switch {
		case u.GetFull():
			p.room, p.view, p.calls = u.GetRoom(), u.GetView(), u.GetCalls()
			p.fulls++
		case u.GetNumber() <= p.number:
			return false
		case u.GetNumber() > p.number+1:
			missed = true
		default:
			if u.GetRoom() != nil {
				p.room = u.GetRoom()
			}
			p.view = merge(p.view, u.GetView())
			p.calls = append(p.calls, u.GetCalls()...)
		}
		if !missed {
			p.number = u.GetNumber()
			p.updates++
			p.seenAt = time.Now()
			for _, a := range u.GetAnswers() {
				p.answers[a.GetId()] = a.GetReason()
				delete(p.pending, a.GetId())
			}
		}
	}
	if missed && time.Since(p.askedAt) < 500*time.Millisecond {
		return false // we have only just asked
	}
	if missed {
		p.askedAt = time.Now()
	}
	return missed
}

func merge(old, change *pb.View) *pb.View {
	if change == nil {
		return old
	}
	out := &pb.View{}
	if old != nil {
		out = proto.CloneOf(old)
	}
	change.ProtoReflect().Range(func(f protoreflect.FieldDescriptor, v protoreflect.Value) bool {
		out.ProtoReflect().Set(f, v)
		return true
	})
	return out
}

func pick(role pb.Role) *pb.ClientMessage {
	return &pb.ClientMessage{Body: &pb.ClientMessage_PickSeat{PickSeat: &pb.PickSeat{Role: role}}}
}

func stillHere(number uint64) *pb.ClientMessage {
	return &pb.ClientMessage{Body: &pb.ClientMessage_StillHere{StillHere: &pb.StillHere{Number: number}}}
}

func start() *pb.ClientMessage {
	return &pb.ClientMessage{Body: &pb.ClientMessage_Start{Start: &pb.Start{}}}
}

func act(kind pb.ActKind, item, district, need string) *pb.ClientMessage {
	return &pb.ClientMessage{Body: &pb.ClientMessage_Act{Act: &pb.Act{Kind: kind, Item: item, District: district, Need: need}}}
}

func say(kind pb.CallKind, district, tool string) *pb.ClientMessage {
	return &pb.ClientMessage{Body: &pb.ClientMessage_Say{Say: &pb.Say{Kind: kind, District: district, Tool: tool}}}
}

var names = []string{"", "Asha", "Ben", "Chitra", "Dev", "Esra", "Farid"}

// sixPeople fills a room, one person in each seat, and starts the match. The
// people are listed by role, so place 0 is empty.
func (w *world) sixPeople(l link) []*person {
	people := make([]*person, 7)
	for role := 1; role <= 6; role++ {
		p := w.person(names[role], l)
		if role == 1 {
			p.create()
		} else {
			p.join(people[1].roomCode())
		}
		people[role] = p
		if no := p.must(pick(pb.Role(role))); no != "" { //nolint:gosec // 1 to 6.
			w.t.Fatalf("%s cannot sit down: %s", p.name, no)
		}
	}
	if w.storms != nil {
		_ = people[1].must(stormy(true))
	}
	if no := people[1].must(start()); no != "" {
		w.t.Fatalf("cannot start: %s", no)
	}
	return people
}

func (p *person) roomCode() string {
	for range 600 {
		code := ""
		p.get(func() { code = p.code })
		if code != "" {
			return code
		}
		time.Sleep(100 * time.Millisecond)
	}
	p.w.t.Fatalf("%s never got a room", p.name)
	return ""
}

func (p *person) phase() pb.Phase {
	var ph pb.Phase
	p.get(func() { ph = p.room.GetPhase() })
	return ph
}
