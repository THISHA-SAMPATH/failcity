// Command balance plays bot matches in bulk and reports how fair they are.
// The same files, seed and number of matches always give the same report.
package main

import (
	"crypto/sha256"
	"encoding/hex"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"runtime/debug"

	"failcity/server/internal/bots"
	"failcity/server/internal/rules"
)

func main() {
	cards := flag.String("cards", "../rules/cards.yaml", "card file")
	levels := flag.String("bots", "../rules/bots.yaml", "bot settings")
	out := flag.String("out", "../docs", "folder for balance.csv and BALANCE.md")
	matches := flag.Int("matches", 10_000, "matches for each setting")
	workers := flag.Int("workers", runtime.NumCPU(), "matches played at once")
	seed := flag.Uint64("seed", 1, "seed of the first match")
	flag.Parse()
	// Matches make much short-lived garbage and keep little, so collect it less
	// often.
	debug.SetGCPercent(800)

	if err := run(*cards, *levels, *out, *matches, *workers, *seed); err != nil {
		fmt.Fprintln(os.Stderr, "balance:", err)
		os.Exit(1)
	}
}

func run(cards, levels, out string, matches, workers int, seed uint64) error {
	if matches < 1 || workers < 1 {
		return fmt.Errorf("matches and workers must be above zero")
	}
	in, err := loadInput(cards, levels)
	if err != nil {
		return err
	}
	r := measure(in, matches, workers, seed)
	table, err := r.csv()
	if err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(out, "balance.csv"), table, 0o600); err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(out, "BALANCE.md"), r.markdown(), 0o600)
}

// input is everything that shapes a match, apart from the seed.
type input struct {
	cfg    rules.Config
	guide  rules.Guide
	levels []bots.Level
	hash   string
}

func loadInput(cards, levels string) (input, error) {
	cardData, err := os.ReadFile(cards) //nolint:gosec // The person running the tool picks the file.
	if err != nil {
		return input{}, err
	}
	botData, err := os.ReadFile(levels) //nolint:gosec // As above.
	if err != nil {
		return input{}, err
	}
	cfg, err := rules.Load(cardData)
	if err != nil {
		return input{}, err
	}
	in := input{cfg: cfg, guide: cfg.Guide()}
	if in.levels, err = bots.Load(botData, in.guide); err != nil {
		return input{}, err
	}
	sum := sha256.New()
	// The lengths keep a line moved from one file to the other from hiding.
	_, _ = fmt.Fprintf(sum, "%d %d\n", len(cardData), len(botData))
	_, _ = sum.Write(cardData)
	_, _ = sum.Write(botData)
	in.hash = hex.EncodeToString(sum.Sum(nil))[:16]
	return in, nil
}
