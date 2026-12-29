// Command gateway accepts browser connections. For now it only reports its health.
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

	addr := cmp.Or(os.Getenv("GATEWAY_ADDR"), "127.0.0.1:8080")
	slog.Info("gateway starting", "addr", addr)
	if err := health.Serve(ctx, addr); err != nil {
		slog.Error("gateway stopped", "err", err)
		os.Exit(1)
	}
}
