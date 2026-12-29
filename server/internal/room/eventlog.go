package room

import (
	"fmt"
	"sync"

	"failcity/server/internal/bots"
	"failcity/server/internal/rules"
)

// Entry is one numbered line of a match's record. The first holds the start,
// and every tick on which something happened adds one more. Playing the
// commands again from the seed gives the same match.
type Entry struct {
	Match    string
	Number   int // from 1, with no gaps
	Tick     int
	Seed     uint64 // these two are set on the first entry only
	Beginner bool
	Commands []rules.Command
	Calls    []bots.Call // people's quick calls, which bots listen to
	Events   []rules.Event
}

// Log keeps the record of every match. An entry is saved before any player
// sees its effect. It holds secrets.
type Log interface {
	Append(e Entry) error
	// Drop forgets a match that nobody can return to.
	Drop(match string)
}

// MemoryLog keeps the record in this process, so it is lost if the process
// stops.
type MemoryLog struct {
	mu      sync.Mutex
	matches map[string][]Entry
}

// NewMemoryLog returns an empty log.
func NewMemoryLog() *MemoryLog { return &MemoryLog{matches: map[string][]Entry{}} }

// Append adds the next entry and refuses one that is out of order.
func (l *MemoryLog) Append(e Entry) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	if want := len(l.matches[e.Match]) + 1; e.Number != want {
		return fmt.Errorf("log entry %d came when %d was next", e.Number, want)
	}
	l.matches[e.Match] = append(l.matches[e.Match], e)
	return nil
}

// Drop forgets a match.
func (l *MemoryLog) Drop(match string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.matches, match)
}
