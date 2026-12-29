package room

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
	"time"

	"failcity/server/internal/rules"
)

// Result is one line about a finished match, or one player's answers about it.
// It never holds a nickname or an address.
type Result struct {
	Kind  string    `json:"kind"` // "match" or "answer"
	Match string    `json:"match"`
	At    time.Time `json:"at"`

	Result *MatchResult  `json:"result,omitempty"`
	Answer *AnswerResult `json:"answer,omitempty"`
}

// MatchResult says how a match went.
type MatchResult struct {
	Winner        string   `json:"winner"`
	Seconds       int      `json:"seconds"`
	PeopleLeft    int      `json:"people_left"`
	Beginner      bool     `json:"beginner"`
	BotLevel      string   `json:"bot_level"`
	Players       []string `json:"players"` // roles with a person at the end
	Repairs       int      `json:"repairs"`
	RepairSeconds float64  `json:"average_repair_seconds"`
	ToolsUsed     int      `json:"tools_used"`
	WrongTools    int      `json:"wrong_tools"`
}

// AnswerResult is what one player said.
type AnswerResult struct {
	Role      string `json:"role"`
	Won       bool   `json:"won"`
	Fun       int    `json:"fun"`
	PlayAgain bool   `json:"play_again"`
}

// Results keeps what the player test needs to know.
type Results interface {
	Save(r Result) error
}

// ResultsFile adds one line of JSON for each result.
type ResultsFile struct {
	mu   sync.Mutex
	path string
}

// NewResultsFile makes the folder for the file. The file comes with the first
// result.
func NewResultsFile(path string) (*ResultsFile, error) {
	return &ResultsFile{path: path}, os.MkdirAll(filepath.Dir(path), 0o700)
}

// Save adds a line.
func (f *ResultsFile) Save(r Result) error {
	line, err := json.Marshal(r)
	if err != nil {
		return err
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	file, err := os.OpenFile(f.path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	_, err = file.Write(append(line, '\n'))
	if closed := file.Close(); err == nil {
		err = closed
	}
	return err
}

// tally follows a match for its result.
type tally struct {
	open        map[target]int // when each fault began
	repairs     int
	repairTicks int
	tools       int
	wrong       int
}

type target struct{ attack, district, need string }

func newTally() *tally { return &tally{open: map[target]int{}} }

func (t *tally) add(events []rules.Event) {
	for _, e := range events {
		at := target{e.Item, e.District, e.Need}
		switch e.Kind {
		case rules.AttackPlayed:
			t.open[at] = e.Tick
		case rules.FaultFixed:
			t.repairs++
			t.repairTicks += e.Tick - t.open[at]
		case rules.ToolUsed:
			t.tools++
			if e.Result == rules.WrongTool {
				t.wrong++
			}
		}
	}
}
