// Command match runs matches. For now it only reports its health.
package main

import (
	"cmp"
	"context"
	"log/slog"
	"os"
	"os/signal"
	"syscall"

	"failcity/server/internal/health"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	addr := cmp.Or(os.Getenv("MATCH_ADDR"), "127.0.0.1:8081")
	slog.Info("match starting", "addr", addr)
	if err := health.Serve(ctx, addr); err != nil {
		slog.Error("match stopped", "err", err)
		os.Exit(1)
	}
}
