package room

import (
	"errors"
	"testing"
)

type table struct {
	all map[string]uint64
	err error
}

func (t *table) Beat(string) error                 { return t.err }
func (t *table) Beats() (map[string]uint64, error) { return t.all, t.err }
func (t *table) Leave(string)                      {}
func (t *table) Claim(string) (bool, error)        { return true, t.err }

// A server may have started since we last looked, or while we were asleep.
func TestAnUnknownOwnerIsLookedUp(t *testing.T) {
	t.Parallel()
	signs := &table{all: map[string]uint64{"new": 1}}
	k := &keeper{signs: signs, name: "we", seen: map[string]sign{}}
	if k.free("new") {
		t.Error("the room of a living server may be taken")
	}
	if !k.free("gone") || !k.free("we") {
		t.Error("a room that belongs to nobody may not be taken")
	}
	signs.err = errors.New("away")
	if k.free("gone") {
		t.Error("nobody can tell, but the room may be taken")
	}
}
