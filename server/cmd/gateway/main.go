// Command gateway accepts browser connections and passes them to the match
// server.
package main

import (
	"cmp"
	"context"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"

	"failcity/server/internal/gateway"
	"failcity/server/internal/health"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	addr := cmp.Or(os.Getenv("GATEWAY_ADDR"), "127.0.0.1:8080")
	match := cmp.Or(os.Getenv("MATCH_URL"), "ws://127.0.0.1:8081/play")
	// The development website runs on another port, so it has to be named.
	origins := strings.FieldsFunc(os.Getenv("GATEWAY_ORIGINS"), func(r rune) bool { return r == ',' })

	mux := http.NewServeMux()
	mux.Handle("GET /healthz", health.NewHandler())
	mux.Handle("/", gateway.Website(os.DirFS(cmp.Or(os.Getenv("WEB_DIR"), "../web/dist"))))
	mux.Handle("GET /play", gateway.New(match, http.DefaultClient, origins, gateway.DefaultLimits()))
	slog.Info("gateway starting", "addr", addr)
	if err := health.Serve(ctx, addr, mux); err != nil {
		slog.Error("gateway stopped", "err", err)
		os.Exit(1)
	}
}
