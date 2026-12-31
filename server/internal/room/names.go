package room

import (
	"crypto/rand"
	"encoding/binary"
	"strings"
	"unicode"
	"unicode/utf8"

	"failcity/server/internal/wire"
)

func newCode() string {
	b := make([]byte, wire.CodeLength)
	_, _ = rand.Read(b) // never fails: it stops the program instead
	for i := range b {
		b[i] = wire.CodeLetters[int(b[i])%len(wire.CodeLetters)]
	}
	return string(b)
}

func newSeed() uint64 {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return binary.LittleEndian.Uint64(b)
}

const (
	shortestName = 2
	longestName  = 16
)

// cleanName tidies the spaces and says whether the nickname is allowed.
// Letters of every script are fine. Marks have to follow a letter.
func cleanName(s string) (string, bool) {
	if len(s) > 4*longestName*2 || !utf8.ValidString(s) {
		return "", false
	}
	s = strings.Join(strings.Fields(s), " ")
	if n := utf8.RuneCountInString(s); n < shortestName || n > longestName {
		return "", false
	}
	const joiner, nonJoiner = '\u200d', '\u200c'
	last := ' '
	letters := 0
	for _, r := range s {
		switch {
		case unicode.IsLetter(r), unicode.IsDigit(r):
			letters++
		case unicode.IsMark(r):
			if last == ' ' {
				return "", false
			}
		case r == joiner, r == nonJoiner:
			// Sinhala, Tamil and Hindi need these after a mark. Anywhere else
			// they are invisible and make two names look the same.
			if !unicode.IsMark(last) {
				return "", false
			}
		case r == ' ', r == '-', r == '_', r == '.', r == '\'':
		default:
			return "", false
		}
		last = r
	}
	return s, letters > 0
}

// newSeedFrom gives the bots dice of their own, so that watching a bot says
// nothing about the cards.
func newSeedFrom(seed uint64) uint64 { return seed ^ 0x6a09e667f3bcc909 }
