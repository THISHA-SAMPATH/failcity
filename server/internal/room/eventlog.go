package room

import (
	"errors"
	"slices"
	"sync"
)

// Place is a position in a room's log. The zero Place is an empty log.
type Place struct {
	Last  uint64 // the newest record
	Whole uint64 // the newest snapshot
}

// ErrNoRoom means that the log has nothing about a room.
var ErrNoRoom = errors.New("there is no such room")

// ErrAway means that the log could not be reached. What was to be written may
// be there or not.
var ErrAway = errors.New("the log is out of reach")

// ErrTaken means that somebody else has written since.
var ErrTaken = errors.New("another server has written to this room")

// Log keeps the record of every room. A record is saved before any player sees
// its effect. It holds secrets.
type Log interface {
	// Append adds a record after the one at at, or fails if that is no longer
	// the last one. whole marks a snapshot, which makes the older records
	// unnecessary for going on.
	Append(code string, at Place, data []byte, whole bool) (Place, error)
	// Read returns the newest snapshot and all that came after it.
	Read(code string) ([][]byte, Place, error)
	// Newest returns the newest snapshot alone, or ErrNoRoom.
	Newest(code string) ([]byte, error)
	Rooms() ([]string, error)
	// Drop forgets a room that nobody can return to. What another server has
	// written after at stays.
	Drop(code string, at Place)
	// Lasts reports whether the log is still there after this process.
	Lasts() bool
}

// MemoryLog keeps the record in this process, so it is lost if the process
// stops.
type MemoryLog struct {
	mu    sync.Mutex
	rooms map[string][][]byte
	whole map[string]uint64
}

// NewMemoryLog returns an empty log.
func NewMemoryLog() *MemoryLog {
	return &MemoryLog{rooms: map[string][][]byte{}, whole: map[string]uint64{}}
}

// Append adds the next record.
func (l *MemoryLog) Append(code string, at Place, data []byte, whole bool) (Place, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if at.Last != uint64(len(l.rooms[code])) {
		return at, ErrTaken
	}
	l.rooms[code] = append(l.rooms[code], slices.Clone(data))
	at.Last++
	if whole {
		at.Whole = at.Last
		l.whole[code] = at.Last
	}
	return at, nil
}

// Read returns what is needed to go on.
func (l *MemoryLog) Read(code string) ([][]byte, Place, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	at := Place{Last: uint64(len(l.rooms[code])), Whole: l.whole[code]}
	if at.Last == 0 {
		return nil, at, nil
	}
	return slices.Clone(l.rooms[code][max(at.Whole, 1)-1:]), at, nil
}

// Rooms lists the rooms that have a record.
func (l *MemoryLog) Rooms() ([]string, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	out := make([]string, 0, len(l.rooms))
	for code := range l.rooms {
		out = append(out, code)
	}
	return out, nil
}

// Newest returns the newest snapshot.
func (l *MemoryLog) Newest(code string) ([]byte, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	at := l.whole[code]
	if at == 0 {
		return nil, ErrNoRoom
	}
	return l.rooms[code][at-1], nil
}

// Drop forgets a room.
func (l *MemoryLog) Drop(code string, at Place) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if at.Last < uint64(len(l.rooms[code])) {
		return
	}
	delete(l.rooms, code)
	delete(l.whole, code)
}

// Lasts is false: the record ends with the process.
func (l *MemoryLog) Lasts() bool { return false }
