package natslog_test

import (
	"context"
	"errors"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"failcity/server/internal/natslog"
	"failcity/server/internal/room"
)

// server is a NATS server of its own, which can be stopped and started again.
type server struct {
	t    *testing.T
	bin  string
	dir  string
	port string
	cmd  *exec.Cmd
}

func newServer(t *testing.T) *server {
	t.Helper()
	bin := os.Getenv("NATS_SERVER")
	if bin == "" {
		if os.Getenv("CI") != "" {
			t.Fatal("NATS_SERVER must name the program")
		}
		t.Skip("NATS_SERVER does not name the program")
	}
	l, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	_, port, _ := net.SplitHostPort(l.Addr().String())
	_ = l.Close()
	s := &server{t: t, bin: bin, dir: filepath.Join(t.TempDir(), "nats"), port: port}
	s.start()
	t.Cleanup(func() { s.stop() })
	return s
}

func (s *server) start() {
	s.cmd = exec.Command(s.bin, "-a", "127.0.0.1", "-p", s.port, "-js", "-sd", s.dir) //nolint:gosec,noctx // It must outlive the call.
	if err := s.cmd.Start(); err != nil {
		s.t.Fatal(err)
	}
}

func (s *server) stop() {
	_ = s.cmd.Process.Kill()
	_ = s.cmd.Wait()
}

func (s *server) open() *natslog.Log {
	s.t.Helper()
	ctx, cancel := context.WithTimeout(s.t.Context(), 20*time.Second)
	defer cancel()
	l, err := natslog.Open(ctx, "nats://127.0.0.1:"+s.port)
	if err != nil {
		s.t.Fatal(err)
	}
	s.t.Cleanup(l.Close)
	return l
}

func texts(all [][]byte) []string {
	var out []string
	for _, b := range all {
		out = append(out, string(b))
	}
	return out
}

// Both logs must behave the same, or the tests with the one in memory would
// prove nothing about the real one.
func TestLogs(t *testing.T) {
	t.Parallel()
	for name, open := range map[string]func(t *testing.T) room.Log{
		"memory": func(*testing.T) room.Log { return room.NewMemoryLog() },
		"nats":   func(t *testing.T) room.Log { t.Helper(); return newServer(t).open() },
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			l := open(t)
			add := func(code string, at room.Place, text string, whole bool) room.Place {
				t.Helper()
				next, err := l.Append(code, at, []byte(text), whole)
				if err != nil {
					t.Fatalf("%s: %v", text, err)
				}
				return next
			}
			read := func(code string, want ...string) room.Place {
				t.Helper()
				got, at, err := l.Read(code)
				if err != nil || !slices.Equal(texts(got), want) {
					t.Fatalf("%s holds %q (%v), want %q", code, texts(got), err, want)
				}
				return at
			}
			one := add("AAAA", room.Place{}, "s1", true)
			other := add("BBBB", room.Place{}, "x1", true)
			two := add("AAAA", one, "a", false)
			read("AAAA", "s1", "a")
			three := add("AAAA", two, "s2", true)
			four := add("AAAA", three, "b", false)
			five := add("AAAA", four, "c", false)
			if at := read("AAAA", "s2", "b", "c"); at != five {
				t.Errorf("the end is at %v, want %v", at, five)
			}

			// Whoever has not seen the last record may not write.
			for _, old := range []room.Place{{}, four} {
				if _, err := l.Append("AAAA", old, []byte("late"), false); err == nil {
					t.Errorf("a write after %v was accepted", old)
				}
			}
			read("AAAA", "s2", "b", "c")

			rooms, err := l.Rooms()
			slices.Sort(rooms)
			if err != nil || !slices.Equal(rooms, []string{"AAAA", "BBBB"}) {
				t.Errorf("the rooms are %v (%v)", rooms, err)
			}
			l.Drop("AAAA", four) // an old owner, which has not seen the last record
			if got, _, err := l.Read("AAAA"); err == nil && len(got) != 0 {
				t.Logf("%q is left", texts(got))
			}
			six := add("AAAA", five, "s3", true)
			l.Drop("AAAA", five)
			if at := read("AAAA", "s3"); at != six {
				t.Errorf("an old owner has erased what came later: %v, want %v", at, six)
			}
			if data, err := l.Newest("AAAA"); err != nil || string(data) != "s3" {
				t.Errorf("the newest snapshot is %q (%v)", data, err)
			}
			if _, err := l.Newest("CCCC"); !errors.Is(err, room.ErrNoRoom) {
				t.Errorf("a room that does not exist: %v", err)
			}
			l.Drop("AAAA", six)
			if rooms, err := l.Rooms(); err != nil || !slices.Equal(rooms, []string{"BBBB"}) {
				t.Errorf("after one was dropped, the rooms are %v (%v)", rooms, err)
			}
			add("AAAA", room.Place{}, "new", true) // the code may come again
			read("AAAA", "new")
			add("BBBB", other, "x2", false)
			read("BBBB", "x1", "x2")
		})
	}
}

func TestTheLogSurvivesNATSBeingKilled(t *testing.T) {
	t.Parallel()
	s := newServer(t)
	l := s.open()
	at, err := l.Append("AAAA", room.Place{}, []byte("0"), true)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"0"}
	var busy sync.WaitGroup
	defer busy.Wait()
	for i := 1; i <= 300; i++ {
		if i%100 == 0 {
			busy.Wait()
			// The program is gone for a moment, while a write is on its way.
			busy.Go(func() {
				s.stop()
				time.Sleep(300 * time.Millisecond)
				s.start()
			})
		}
		if at, err = l.Append("AAAA", at, []byte(strconv.Itoa(i)), false); err != nil {
			t.Fatalf("write %d: %v", i, err)
		}
		want = append(want, strconv.Itoa(i))
	}
	busy.Wait()
	got, _, err := s.open().Read("AAAA")
	if err != nil || !slices.Equal(texts(got), want) {
		t.Fatalf("%d records came back (%v), want each of the %d once", len(got), err, len(want))
	}
}

// The record is saved, but the answer never comes.
func TestALostAnswerDoesNotCountTwice(t *testing.T) {
	t.Parallel()
	s := newServer(t)
	s.open().Close() // wait until it is there
	front, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = front.Close() }()
	var deaf atomic.Bool // swallow what NATS says, and then hang up
	var swallowed atomic.Int32
	go func() {
		for {
			near, err := front.Accept()
			if err != nil {
				return
			}
			far, err := (&net.Dialer{}).DialContext(t.Context(), "tcp", "127.0.0.1:"+s.port)
			if err != nil {
				_ = near.Close()
				continue
			}
			go func() { _, _ = io.Copy(far, near); _ = far.Close() }()
			go func() {
				defer func() { _ = near.Close() }()
				b := make([]byte, 64<<10)
				for {
					n, err := far.Read(b)
					if err != nil {
						return
					}
					if deaf.CompareAndSwap(true, false) {
						swallowed.Add(1)
						return
					}
					if _, err := near.Write(b[:n]); err != nil {
						return
					}
				}
			}()
		}
	}()
	l, err := natslog.Open(t.Context(), "nats://"+front.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	at := room.Place{}
	var want []string
	for i := range 20 {
		deaf.Store(i%2 == 1)
		if at, err = l.Append("AAAA", at, []byte(strconv.Itoa(i)), i == 0); err != nil {
			t.Fatalf("write %d: %v", i, err)
		}
		want = append(want, strconv.Itoa(i))
	}
	got, _, err := l.Read("AAAA")
	if err != nil || !slices.Equal(texts(got), want) || swallowed.Load() != 10 {
		t.Errorf("%q came back after %d lost answers (%v), want %q", texts(got), swallowed.Load(), err, want)
	}
}

func TestSignsOfLife(t *testing.T) {
	t.Parallel()
	s := newServer(t)
	one, two := s.open(), s.open()
	for _, name := range []string{"one", "two"} {
		if err := one.Beat(name); err != nil {
			t.Fatal(err)
		}
	}
	before, err := two.Beats()
	if err != nil || len(before) != 2 {
		t.Fatalf("%v (%v), want both", before, err)
	}
	if err := one.Beat("one"); err != nil {
		t.Fatal(err)
	}
	one.Leave("two")
	after, err := two.Beats()
	if err != nil || len(after) != 1 || after["one"] <= before["one"] {
		t.Errorf("%v became %v (%v)", before, after, err)
	}
	s.stop()
	if _, err := two.Beats(); err == nil {
		t.Error("NATS is gone, but the signs could be read")
	}
	if err := two.Beat("two"); err == nil {
		t.Error("NATS is gone, but a sign was given")
	}
}

func TestOneStormAtATime(t *testing.T) {
	t.Parallel()
	s := newServer(t)
	one, two := s.open(), s.open()
	if ok, err := one.Claim("one"); !ok || err != nil {
		t.Fatalf("the first server may not: %v", err)
	}
	if ok, err := two.Claim("two"); ok || err != nil {
		t.Fatalf("two servers may strike at once (%v)", err)
	}
	if all, _ := one.Beats(); len(all) != 0 {
		t.Errorf("a claim looks like a server: %v", all)
	}
	time.Sleep(12 * time.Second)
	if ok, err := two.Claim("two"); !ok || err != nil {
		t.Errorf("nobody may strike any more: %v", err)
	}
}

func TestOpenGivesUp(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithTimeout(t.Context(), 500*time.Millisecond)
	defer cancel()
	if _, err := natslog.Open(ctx, "nats://127.0.0.1:1"); err == nil {
		t.Error("there is no server, but it was opened")
	}
}
