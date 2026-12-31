package wire

import "strings"

// RoomHeader asks a match server for one room before the browser is let in, or
// for a new one with NewRoom. Only the gateway sets it. The answer is 421 if
// the room is somewhere else, 404 if there is none, and 503 if the server
// cannot tell because it has lost touch with the log.
const RoomHeader = "X-Room"

// NewRoom in RoomHeader stands for a room that does not exist yet.
const NewRoom = "new"

// CodeLetters leaves out 0, O, 1 and I, which people mix up when they read a
// code aloud. There are 32, so a random byte picks one without bias.
const (
	CodeLetters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	CodeLength  = 6
)

// CleanCode tidies a room code that somebody has typed, and says whether it can
// be one. Nothing else may become part of a header or a subject.
func CleanCode(s string) (string, bool) {
	s = strings.ToUpper(strings.TrimSpace(s))
	if len(s) != CodeLength || strings.Trim(s, CodeLetters) != "" {
		return "", false
	}
	return s, true
}
