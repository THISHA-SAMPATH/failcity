// Command match runs the rooms and matches. Only the gateway should be able to
// reach it.
package main

import (
	"cmp"
	"context"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"

	"failcity/server/internal/bots"
	"failcity/server/internal/health"
	"failcity/server/internal/room"
	"failcity/server/internal/rules"
)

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
	hub := room.NewHub(ctx, cfg, levels, room.NewMemoryLog(), results, room.DefaultLimits())
	mux := http.NewServeMux()
	mux.Handle("/", health.NewHandler())
	mux.Handle("GET /play", hub)
	slog.Info("match server starting", "addr", addr)
	if err := health.Serve(ctx, addr, mux); err != nil {
		return err
	}
	hub.Wait() // the players still have to be told
	return nil
}
