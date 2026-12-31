package natslog_test

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
	"google.golang.org/protobuf/proto"

	pb "failcity/server/internal/failcityv1"
	"failcity/server/internal/gateway"
	logpb "failcity/server/internal/logv1"
	"failcity/server/internal/wire"
)

// These tests use the real programs, because nothing else shows what a killed
// or a frozen process does to its connections and locks.

type program struct {
	addr string
	cmd  *exec.Cmd
}

type processes struct {
	t    *testing.T
	nats *server
	bin  string
	all  []*program
	env  []string
}

func newProcesses(t *testing.T, env ...string) *processes {
	t.Helper()
	n := newServer(t)
	p := &processes{t: t, nats: n, bin: filepath.Join(t.TempDir(), "match"), env: env}
	build := exec.CommandContext(t.Context(), "go", "build", "-o", p.bin, "../../cmd/match") //nolint:gosec // A file of the test.
	if out, err := build.CombinedOutput(); err != nil {
		t.Fatalf("%v: %s", err, out)
	}
	for range 2 {
		l, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		p.all = append(p.all, &program{addr: l.Addr().String()})
		_ = l.Close()
	}
	for _, one := range p.all {
		p.start(one)
		t.Cleanup(func() { p.kill(one) })
	}
	return p
}

func (p *processes) start(one *program) {
	p.t.Helper()
	c := exec.Command(p.bin) //nolint:gosec,noctx // It is killed by the test.
	c.Dir = "../../"
	c.Env = append(os.Environ(), "MATCH_ADDR="+one.addr, "NATS_URL=nats://127.0.0.1:"+p.nats.port,
		"RESULTS_FILE="+filepath.Join(p.t.TempDir(), "results.jsonl"))
	c.Env = append(c.Env, p.env...)
	if err := c.Start(); err != nil {
		p.t.Fatal(err)
	}
	one.cmd = c
	for range 200 {
		if res, err := http.Get("http://" + one.addr + "/healthz"); err == nil { //nolint:gosec,noctx // Our own program.
			_ = res.Body.Close()
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	p.t.Fatal("a match server does not start")
}

func (p *processes) kill(one *program) {
	_ = one.cmd.Process.Kill()
	_ = one.cmd.Wait()
}

// owner asks each server for the room, as the gateway does.
func (p *processes) owner(code string) *program {
	p.t.Helper()
	for range 100 {
		for _, one := range p.all {
			ctx, cancel := context.WithTimeout(p.t.Context(), time.Second)
			c, res, err := websocket.Dial(ctx, "ws://"+one.addr+"/play", &websocket.DialOptions{HTTPHeader: http.Header{wire.RoomHeader: {code}}})
			cancel()
			if res != nil && res.Body != nil {
				_ = res.Body.Close()
			}
			if err == nil {
				_ = c.CloseNow()
				return one
			}
		}
		time.Sleep(50 * time.Millisecond)
	}
	p.t.Fatal("nobody has the room")
	return nil
}

// browser plays alone. It makes calls all the time and repeats each one until
// it is answered.
type browser struct {
	t         *testing.T
	to        string
	code      string
	token     string
	id        uint64
	waiting   bool
	asked     time.Time
	confirmed []uint64
	tick      uint32
	back      uint32 // the furthest that the clock went back
	moved     time.Time
	gap       time.Duration // the longest time without a new tick
	goodbye   string
	tries     int
	storm     bool
	report    *pb.StormReport
}

func (b *browser) playFor(d time.Duration) {
	b.t.Helper()
	for end := time.Now().Add(d); time.Now().Before(end) && b.goodbye == ""; {
		b.connect(end)
		wait := time.Second
		if b.tries == 0 {
			wait = 500 * time.Millisecond
		}
		b.tries++
		time.Sleep(min(wait, time.Until(end)))
	}
}

func (b *browser) connect(end time.Time) {
	ctx, cancel := context.WithDeadline(b.t.Context(), end)
	defer cancel()
	c, res, err := websocket.Dial(ctx, b.to, nil)
	if res != nil && res.Body != nil {
		_ = res.Body.Close()
	}
	if err != nil {
		return
	}
	defer func() { _ = c.CloseNow() }()
	hello := &pb.ClientMessage{Id: 1, Body: &pb.ClientMessage_CreateRoom{CreateRoom: &pb.CreateRoom{Nickname: "Asha"}}}
	if b.token != "" {
		hello = &pb.ClientMessage{Id: 1, Body: &pb.ClientMessage_Resume{Resume: &pb.Resume{Code: b.code, Token: b.token}}}
	}
	if wire.Write(ctx, c, time.Second, hello) != nil {
		return
	}
	for {
		m := &pb.ServerMessage{}
		if wire.Read(ctx, c, 5*time.Second, m) != nil {
			return
		}
		b.receive(m)
		if b.goodbye != "" {
			return
		}
		if b.token == "" || b.waiting && time.Since(b.asked) < 2*time.Second {
			continue
		}
		if !b.waiting {
			b.id++
		}
		b.waiting, b.asked = true, time.Now()
		ask := &pb.ClientMessage{Id: b.id, Body: &pb.ClientMessage_Start{Start: &pb.Start{}}}
		if b.id == 2 && b.storm {
			ask.Body = &pb.ClientMessage_Settings{Settings: &pb.Settings{BotLevel: "normal", Storm: true}}
		} else if b.id > 3 {
			ask.Body = &pb.ClientMessage_Say{Say: &pb.Say{Kind: pb.CallKind_CALL_KIND_LOOK_AT, District: "water"}}
		}
		if wire.Write(ctx, c, time.Second, ask) != nil {
			return
		}
		if wire.Write(ctx, c, time.Second, &pb.ClientMessage{Body: &pb.ClientMessage_StillHere{StillHere: &pb.StillHere{}}}) != nil {
			return
		}
	}
}

func (b *browser) receive(m *pb.ServerMessage) {
	switch x := m.Body.(type) {
	case *pb.ServerMessage_Welcome:
		b.code, b.token, b.tries = x.Welcome.GetCode(), x.Welcome.GetToken(), 0
		b.id = max(b.id, 1)
	case *pb.ServerMessage_Answer:
		b.goodbye = "refused: " + x.Answer.GetReason()
	case *pb.ServerMessage_Goodbye:
		b.goodbye = x.Goodbye.GetReason()
	case *pb.ServerMessage_Update:
		if r := x.Update.GetRoom(); r != nil {
			b.report = r.GetStormReport()
		}
		if v := x.Update.GetView(); v != nil && v.GetTick() != b.tick {
			if v.GetTick() < b.tick {
				b.back = max(b.back, b.tick-v.GetTick())
			}
			if v.GetTick() > b.tick {
				if !b.moved.IsZero() {
					b.gap = max(b.gap, time.Since(b.moved))
				}
				b.moved = time.Now()
			}
			b.tick = v.GetTick()
		}
		for _, a := range x.Update.GetAnswers() {
			if a.GetId() != b.id || !b.waiting {
				continue
			}
			b.waiting = false
			if a.GetReason() == "" && b.id > 3 {
				b.confirmed = append(b.confirmed, b.id)
			}
		}
	}
}

// check reads the whole log. Every confirmed call must be there exactly once.
func (p *processes) check(b *browser) {
	p.t.Helper()
	if b.goodbye != "" || len(b.confirmed) < 20 {
		p.t.Fatalf("goodbye %q after %d confirmed calls", b.goodbye, len(b.confirmed))
	}
	if b.back > 10 {
		p.t.Errorf("the clock went back by %d ticks", b.back)
	}
	conn, err := nats.Connect("nats://127.0.0.1:" + p.nats.port)
	if err != nil {
		p.t.Fatal(err)
	}
	defer conn.Close()
	js, err := jetstream.New(conn)
	if err != nil {
		p.t.Fatal(err)
	}
	stream, err := js.Stream(p.t.Context(), "ROOMS")
	if err != nil {
		p.t.Fatal(err)
	}
	info, err := stream.Info(p.t.Context())
	if err != nil {
		p.t.Fatal(err)
	}
	times := map[uint64]int{}
	number, last := uint64(0), uint32(0)
	for seq := info.State.FirstSeq; seq <= info.State.LastSeq; seq++ {
		m, err := stream.GetMsg(p.t.Context(), seq)
		if err != nil {
			p.t.Fatal(err)
		}
		rec := &logpb.Record{}
		if err := proto.Unmarshal(m.Data, rec); err != nil {
			p.t.Fatal(err)
		}
		if s := rec.GetSnapshot(); s != nil {
			if s.GetNumber() < number {
				p.t.Errorf("owner %d wrote after owner %d", s.GetNumber(), number)
			}
			number = s.GetNumber()
		}
		if s := rec.GetStep(); s != nil {
			if s.GetTick() <= last {
				p.t.Errorf("tick %d was written after tick %d", s.GetTick(), last)
			}
			last = s.GetTick()
			for _, c := range s.GetCalls() {
				times[c.GetId()]++
			}
		}
	}
	for _, id := range b.confirmed {
		if times[id] != 1 {
			p.t.Errorf("call %d was confirmed and is in the log %d times", id, times[id])
		}
	}
	p.t.Logf("%d confirmed calls, each once in the log; %d owners", len(b.confirmed), number)
}

func (p *processes) play() *browser {
	p.t.Helper()
	g := gateway.New([]string{"ws://" + p.all[0].addr + "/play", "ws://" + p.all[1].addr + "/play"}, http.DefaultClient, nil, gateway.DefaultLimits())
	front := httptest.NewServer(g)
	p.t.Cleanup(front.Close)
	b := &browser{t: p.t, to: "ws" + strings.TrimPrefix(front.URL, "http"), storm: slices.Contains(p.env, "STORM=on")}
	b.playFor(4 * time.Second)
	if b.tick == 0 {
		p.t.Fatalf("the match has not begun: %q", b.goodbye)
	}
	return b
}

// KILLS sets how often the owner is killed, for measuring.
func TestProcessKills(t *testing.T) {
	t.Parallel()
	p := newProcesses(t)
	b := p.play()
	kills := 5
	if n, err := strconv.Atoi(os.Getenv("KILLS")); err == nil {
		kills = n
	}
	var gaps []time.Duration
	for i := range kills {
		one := p.owner(b.code)
		b.gap = 0
		p.kill(one)
		b.playFor(1500 * time.Millisecond)
		p.start(one)
		b.playFor(time.Duration(3500+i*137%700) * time.Millisecond)
		gaps = append(gaps, b.gap.Round(10*time.Millisecond))
	}
	b.playFor(2 * time.Second)
	p.check(b)
	slices.Sort(gaps)
	t.Logf("the match stood still for %v in the middle, %v at best and %v at worst", gaps[len(gaps)/2], gaps[0], gaps[len(gaps)-1])
	if worst := gaps[len(gaps)-1]; worst > 6*time.Second {
		t.Errorf("a takeover took %v", worst)
	}
}

// The Storm, with programs that really kill themselves. STORMS sets how many,
// for measuring.
func TestAProcessStorm(t *testing.T) {
	t.Parallel()
	cards, err := os.ReadFile("../../../rules/cards.yaml")
	if err != nil {
		t.Fatal(err)
	}
	// It comes in the last 80 seconds, and nobody wants to wait for that.
	short := filepath.Join(t.TempDir(), "cards.yaml")
	if err := os.WriteFile(short, []byte(strings.Replace(string(cards), "seconds: 600", "seconds: 90", 1)), 0o600); err != nil { //nolint:gosec // A file of the test.
		t.Fatal(err)
	}
	storms := 1
	if n, err := strconv.Atoi(os.Getenv("STORMS")); err == nil {
		storms = n
	}
	for range storms {
		t.Run("", func(t *testing.T) {
			t.Parallel()
			p := newProcesses(t, "STORM=on", "CARDS_FILE="+short)
			b := p.play()
			first := p.owner(b.code)
			b.gap = 0
			for range 60 {
				if b.report.GetOver() {
					break
				}
				b.playFor(time.Second)
			}
			if !b.report.GetOver() {
				t.Fatalf("no Storm at tick %d: %q", b.tick, b.goodbye)
			}
			_ = first.cmd.Wait()
			if s, ok := first.cmd.ProcessState.Sys().(syscall.WaitStatus); !ok || s.Signal() != syscall.SIGKILL {
				t.Errorf("the server ended with %v", first.cmd.ProcessState)
			}
			b.playFor(2 * time.Second)
			p.check(b)
			told := time.Duration(b.report.GetMilliseconds()) * time.Millisecond
			if (told-b.gap).Abs() > time.Second || told > 6*time.Second {
				t.Errorf("the report says %v, but the clock stood still for %v", told, b.gap)
			}
			t.Logf("the report says %v, and the clock stood still for %v", told, b.gap.Round(time.Millisecond))
		})
	}
}

func TestAProcessFreezes(t *testing.T) {
	t.Parallel()
	p := newProcesses(t)
	b := p.play()
	one := p.owner(b.code)
	b.gap = 0
	if err := one.cmd.Process.Signal(syscall.SIGSTOP); err != nil {
		t.Fatal(err)
	}
	b.playFor(20 * time.Second)
	if err := one.cmd.Process.Signal(syscall.SIGCONT); err != nil {
		t.Fatal(err)
	}
	b.playFor(5 * time.Second)
	if p.owner(b.code) == one {
		t.Error("the match is back on the server that was frozen")
	}
	p.check(b)
	t.Logf("the match stood still for %v", b.gap.Round(10*time.Millisecond))
}

func TestNATSIsGoneForAMoment(t *testing.T) {
	t.Parallel()
	for _, away := range []time.Duration{2 * time.Second, 9 * time.Second} {
		t.Run(away.String(), func(t *testing.T) {
			t.Parallel()
			p := newProcesses(t)
			b := p.play()
			b.gap = 0
			p.nats.stop()
			b.playFor(away)
			p.nats.start()
			b.playFor(12 * time.Second)
			p.check(b)
			t.Logf("the match stood still for %v", b.gap.Round(10*time.Millisecond))
		})
	}
}
