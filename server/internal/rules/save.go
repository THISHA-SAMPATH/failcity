package rules

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
)

// Save writes down the whole match, so that another server can go on with it.
// It holds secrets.
func (m *Match) Save() ([]byte, error) { return json.Marshal(m.s) }

// Restore brings back a match from Save. cfg must have the same Fingerprint.
func Restore(data []byte, cfg Config) (*Match, error) {
	m := New(0, cfg)
	var s state
	d := json.NewDecoder(bytes.NewReader(data))
	d.DisallowUnknownFields()
	if err := d.Decode(&s); err != nil {
		return nil, fmt.Errorf("saved match: %w", err)
	}
	if s.Outcome == "" || len(s.Districts) != len(m.s.Districts) || len(s.Missing) != len(m.s.Missing) ||
		len(s.NeighbourDown) != len(m.s.NeighbourDown) || len(s.LockedUntil) != len(m.s.LockedUntil) || len(s.LogsUntil) != len(m.s.LogsUntil) {
		return nil, errors.New("saved match: it does not fit these cards")
	}
	m.s = s
	return m, nil
}

// Fingerprint identifies the cards. The state refers to them by their place in
// the file, so with other cards it would mean something else.
func (c Config) Fingerprint() string {
	c.Beginner = false
	sum := sha256.Sum256(fmt.Appendf(nil, "%+v", c))
	return hex.EncodeToString(sum[:8])
}
