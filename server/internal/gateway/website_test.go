package gateway

import (
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

func TestWebsite(t *testing.T) {
	h := Website(fstest.MapFS{"index.html": {Data: []byte("home")}, "assets/a-1.js": {Data: []byte("code")}})
	for _, c := range []struct {
		method, path string
		status       int
		cache        string
	}{
		{"GET", "/", 200, "no-cache"},
		{"GET", "/assets/a-1.js", 200, "immutable"},
		{"GET", "/assets/", 404, ""},
		{"GET", "/missing", 404, ""},
		{"GET", "/../go.mod", 404, ""},
		{"POST", "/", 405, ""},
	} {
		rec := httptest.NewRecorder()
		req := httptest.NewRequestWithContext(t.Context(), c.method, "/", nil)
		req.URL.Path = c.path
		h.ServeHTTP(rec, req)
		if rec.Code != c.status || !strings.Contains(rec.Header().Get("Cache-Control"), c.cache) {
			t.Errorf("%s %s: %d, %q", c.method, c.path, rec.Code, rec.Header().Get("Cache-Control"))
		}
		if csp := rec.Header().Get("Content-Security-Policy"); !strings.Contains(csp, "default-src 'self'") {
			t.Errorf("%s: policy %q", c.path, csp)
		}
	}
}
