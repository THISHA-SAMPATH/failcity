package room

import (
	"crypto/sha256"

	pb "failcity/server/internal/failcityv1"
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

// Entries returns the record of the only match in the log.
func (l *MemoryLog) Entries() []Entry {
	l.mu.Lock()
	defer l.mu.Unlock()
	for _, e := range l.matches {
		return e
	}
	return nil
}

// CleanName is the nickname check.
var CleanName = cleanName
