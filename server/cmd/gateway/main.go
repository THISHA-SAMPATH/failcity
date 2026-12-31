// Command gateway accepts browser connections and passes them to the match
// servers.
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
	comma := func(r rune) bool { return r == ',' }
	matches := strings.FieldsFunc(cmp.Or(os.Getenv("MATCH_URL"), "ws://127.0.0.1:8081/play"), comma)
	// The development website runs on another port, so it has to be named.
	origins := strings.FieldsFunc(os.Getenv("GATEWAY_ORIGINS"), comma)

	mux := http.NewServeMux()
	mux.Handle("GET /healthz", health.NewHandler())
	mux.Handle("/", gateway.Website(os.DirFS(cmp.Or(os.Getenv("WEB_DIR"), "../web/dist"))))
	mux.Handle("GET /play", gateway.New(matches, http.DefaultClient, origins, gateway.DefaultLimits()))
	slog.Info("gateway starting", "addr", addr)
	if err := health.Serve(ctx, addr, mux); err != nil {
		slog.Error("gateway stopped", "err", err)
		os.Exit(1)
	}
}
