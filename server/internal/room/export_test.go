package room

import (
	"crypto/sha256"

	"google.golang.org/protobuf/proto"

	pb "failcity/server/internal/failcityv1"
	logpb "failcity/server/internal/logv1"
	"failcity/server/internal/rules"
)

// SetSeed makes every match start from the same seed.
func (h *Hub) SetSeed(seed uint64) { h.seed = func() uint64 { return seed } }

// Now returns a role's view and the hash of the whole match.
func (h *Hub) Now(code string, role pb.Role) (v *pb.View, hash [sha256.Size]byte, ok bool) {
	r := h.find(code)
	if r == nil {
		return nil, hash, false
	}
	ok = r.do(func() { v, hash = toView(r.match.View(rules.Role(role))), r.match.StateHash() }) //nolint:gosec // 1 to 6.
	return v, hash, ok
}

// Has reports whether this server runs the room.
func (h *Hub) Has(code string) bool { return h.find(code) != nil }

// Entry is one record of a match, as the tests read it.
type Entry struct {
	Tick     int
	Seed     uint64 // on a snapshot only
	Commands []rules.Command
	IDs      []uint64 // of the people's commands, zero for a bot's
	Calls    int
	Events   []rules.Event
}

// Decode reads one record.
func Decode(data []byte) Entry {
	rec := &logpb.Record{}
	if err := proto.Unmarshal(data, rec); err != nil {
		panic(err)
	}
	if s := rec.GetSnapshot(); s != nil {
		return Entry{Tick: int(s.GetMatch().GetTick()), Seed: s.GetMatch().GetSeed()}
	}
	st := rec.GetStep()
	e := Entry{Tick: int(st.GetTick()), Calls: len(st.GetCalls()), Events: eventsFromLog(st.GetEvents())}
	for _, c := range st.GetCommands() {
		e.Commands, e.IDs = append(e.Commands, commandFromLog(c)), append(e.IDs, c.GetId())
	}
	return e
}

// Entries returns the newest match of the only room in the log: its start and
// then every step.
func (l *MemoryLog) Entries() []Entry {
	l.mu.Lock()
	defer l.mu.Unlock()
	var out []Entry
	for _, records := range l.rooms {
		for _, data := range records {
			e := Decode(data)
			switch {
			case e.Seed != 0 && e.Tick == 0:
				out = []Entry{e}
			case e.Seed == 0 && e.Tick > 0:
				out = append(out, e)
			}
		}
	}
	return out
}

// CleanName is the nickname check.
var CleanName = cleanName
