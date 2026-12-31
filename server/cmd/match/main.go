// Command match runs the rooms and matches. Only the gateway should be able to
// reach it.
package main

import (
	"cmp"
	"context"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"failcity/server/internal/bots"
	"failcity/server/internal/health"
	"failcity/server/internal/natslog"
	"failcity/server/internal/room"
	"failcity/server/internal/rules"
)

const natsPatience = 30 * time.Second // NATS may start at the same time

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx); err != nil {
		slog.Error("match server stopped", "err", err)
		os.Exit(1)
	}
}

func run(ctx context.Context) error {
	cards, err := os.ReadFile(cmp.Or(os.Getenv("CARDS_FILE"), "../rules/cards.yaml")) //nolint:gosec // Set by whoever runs the server.
	if err != nil {
		return err
	}
	cfg, err := rules.Load(cards)
	if err != nil {
		return err
	}
	settings, err := os.ReadFile(cmp.Or(os.Getenv("BOTS_FILE"), "../rules/bots.yaml")) //nolint:gosec // As above.
	if err != nil {
		return err
	}
	levels, err := bots.Load(settings, cfg.Guide())
	if err != nil {
		return err
	}

	results, err := room.NewResultsFile(cmp.Or(os.Getenv("RESULTS_FILE"), "../playtest/results.jsonl"))
	if err != nil {
		return err
	}
	addr := cmp.Or(os.Getenv("MATCH_ADDR"), "127.0.0.1:8081")
	slog.SetDefault(slog.With("server", addr)) // several write to one screen
	port, err := (&net.ListenConfig{}).Listen(ctx, "tcp", addr)
	if err != nil {
		return err
	}
	defer func() { _ = port.Close() }()
	log, signs, done, err := openLog(ctx)
	if err != nil {
		return err
	}
	defer done()
	hub := room.NewHub(ctx, cfg, levels, log, results, room.DefaultLimits())
	if os.Getenv("STORM") == "on" {
		hub.AllowStorm(die)
	}
	if signs != nil {
		if err := hub.Share(signs); err != nil {
			return err
		}
	}
	mux := http.NewServeMux()
	mux.Handle("/", health.NewHandler())
	mux.Handle("GET /play", hub)
	slog.Info("match server starting", "addr", addr)
	if err := health.ServeOn(ctx, port, mux); err != nil {
		return err
	}
	hub.Wait() // the rooms still have to be saved, or the players told
	return nil
}

// die ends the program as a crash would. A proper stop would hand the matches
// over, and that is not what the Storm is about.
func die() {
	_ = syscall.Kill(os.Getpid(), syscall.SIGKILL)
	os.Exit(137) //nolint:mnd // The first program in a container ignores its own SIGKILL.
}

// openLog uses NATS if it is set. It never falls back to the memory by itself,
// because then matches would be lost without anybody expecting it.
func openLog(ctx context.Context) (room.Log, room.Signs, func(), error) {
	url := os.Getenv("NATS_URL")
	if url == "" {
		slog.Warn("NATS_URL is not set, so matches are lost when this server stops")
		return room.NewMemoryLog(), nil, func() {}, nil
	}
	ctx, cancel := context.WithTimeout(ctx, natsPatience)
	defer cancel()
	l, err := natslog.Open(ctx, url)
	if err != nil {
		return nil, nil, nil, err
	}
	return l, l, l.Close, nil
}
