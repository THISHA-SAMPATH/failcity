package room_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	pb "failcity/server/internal/failcityv1"
	"failcity/server/internal/room"
)

func feedback(fun uint32, again bool) *pb.ClientMessage {
	return &pb.ClientMessage{Body: &pb.ClientMessage_Feedback{Feedback: &pb.Feedback{Fun: fun, PlayAgain: again}}}
}

func rematch() *pb.ClientMessage {
	return &pb.ClientMessage{Body: &pb.ClientMessage_Rematch{Rematch: &pb.Rematch{}}}
}

func TestAnswersAndRematch(t *testing.T) {
	t.Parallel()
	inWorld(t, nil, func(w *world) {
		t := w.t
		ask := func(p *person, m *pb.ClientMessage, want string) {
			t.Helper()
			if got := p.must(m); got != want {
				t.Errorf("%s asked %v: %q, want %q", p.name, m, got, want)
			}
		}
		host := w.person("Asha", link{}).create()
		guest := w.person("Ben", link{}).join(host.roomCode())
		ask(host, pick(pb.Role_ROLE_DETECTIVE), "")
		ask(guest, pick(pb.Role_ROLE_PLANNER), "")
		ask(host, feedback(3, true), room.AnsweredBefore)
		ask(host, start(), "")
		ask(host, rematch(), room.StillPlaying)
		for host.phase() != pb.Phase_PHASE_OVER {
			time.Sleep(time.Second)
		}

		ask(host, feedback(0, true), room.BadAnswer)
		ask(host, feedback(6, true), room.BadAnswer)
		ask(host, feedback(4, true), "")
		ask(host, feedback(4, true), room.AnsweredBefore)
		ask(guest, rematch(), room.NotHost)
		ask(host, rematch(), "")
		// Somebody slow can still answer from the lobby.
		ask(guest, feedback(2, false), "")

		all := w.saved.all()
		if len(all) != 3 {
			t.Fatalf("%d results, want 3: %v", len(all), all)
		}
		m := all[0].Result
		if m == nil || m.Repairs == 0 || m.RepairSeconds < 1 || m.ToolsUsed < m.WrongTools || len(m.Players) != 2 || m.Seconds < 60 {
			t.Errorf("the match result is %+v", m)
		}
		a, b := all[1].Answer, all[2].Answer
		if a.Role != "detective" || a.Fun != 4 || !a.PlayAgain || b.Role != "planner" || b.Fun != 2 || b.PlayAgain || a.Won == b.Won {
			t.Errorf("the answers are %+v and %+v", a, b)
		}

		// They change seats, so nothing of the old role may be left.
		host.get(func() {
			if host.room.GetPhase() != pb.Phase_PHASE_LOBBY || host.view != nil {
				t.Errorf("in the lobby: %v, %v", host.room.GetPhase(), host.view)
			}
		})
		ask(guest, pick(pb.Role_ROLE_TIMER), "")
		ask(host, pick(pb.Role_ROLE_PLANNER), "")
		ask(host, start(), "")
		time.Sleep(5 * time.Second)
		host.get(func() {
			if host.view.GetLogs() != nil || host.view.GetHand() == nil || host.view.GetTick() > 100 {
				t.Errorf("the second match begins with %v", host.view)
			}
		})
		host.leave()
		guest.leave()
	})
}

func TestResultsFile(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "new", "results.jsonl")
	f, err := room.NewResultsFile(path)
	if err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := f.Save(room.Result{Kind: "answer", Match: "m", Answer: &room.AnswerResult{Role: "timer", Fun: 5}}); err != nil {
			t.Fatal(err)
		}
	}
	data, err := os.ReadFile(path) //nolint:gosec // Our own temporary file.
	if err != nil {
		t.Fatal(err)
	}
	if got := strings.Count(string(data), "\"fun\":5,\"play_again\":false}}\n"); got != 2 {
		t.Errorf("the file is %s", data)
	}
}
