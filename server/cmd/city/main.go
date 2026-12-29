// Command city drives the city's services. For now it only reports its health.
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

	addr := cmp.Or(os.Getenv("CITY_ADDR"), "127.0.0.1:8082")
	slog.Info("city starting", "addr", addr)
	if err := health.Serve(ctx, addr, health.NewHandler()); err != nil {
		slog.Error("city stopped", "err", err)
		os.Exit(1)
	}
}
