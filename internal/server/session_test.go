package server

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"ops-studio/internal/paths"
)

const testToken = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

// signedIn serves requests the way the app's own page sends them: with a session, and an Origin unless the
// test sets another one.
func signedIn(app *App) http.Handler {
	app.Token = testToken
	h := app.Handler()
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.AddCookie(app.sessionCookie())
		if r.Header.Get("Origin") == "" {
			r.Header.Set("Origin", "http://"+r.Host)
		}
		h.ServeHTTP(w, r)
	})
}

func newTestApp(t *testing.T) *App {
	t.Helper()
	p, err := paths.Discover(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return NewApp(p)
}

func TestEveryEndpointNeedsASession(t *testing.T) {
	app := newTestApp(t)
	app.Token = testToken
	h := app.Handler()
	noToken := newTestApp(t)
	stale := *app
	stale.Token = strings.Repeat("0", 64)

	count := 0
	app.apiRoutes(func(pattern string, _ func(http.ResponseWriter, *http.Request)) {
		count++
		method, path, _ := strings.Cut(pattern, " ")
		path = strings.NewReplacer("{", "", "}", "").Replace(path)
		for name, tc := range map[string]struct {
			h      http.Handler
			cookie *http.Cookie
		}{
			"no session":       {h, nil},
			"wrong value":      {h, &http.Cookie{Name: app.sessionCookie().Name, Value: "x"}},
			"replaced token":   {h, &http.Cookie{Name: app.sessionCookie().Name, Value: stale.sessionCookie().Value}},
			"app has no token": {noToken.Handler(), noToken.sessionCookie()},
		} {
			req := httptest.NewRequest(method, "http://127.0.0.1:17890"+path, strings.NewReader("{}"))
			req.Header.Set("Origin", "http://127.0.0.1:17890")
			if tc.cookie != nil {
				req.AddCookie(tc.cookie)
			}
			rec := httptest.NewRecorder()
			tc.h.ServeHTTP(rec, req)
			if rec.Code != http.StatusUnauthorized || !strings.Contains(rec.Body.String(), `"code":"session"`) {
				t.Errorf("%s, %s: got %d %s", pattern, name, rec.Code, rec.Body.String())
			}
		}
	})
	if count < 50 {
		t.Errorf("only %d endpoints checked", count)
	}
	for _, path := range []string{"/", "/healthz", "/some/page"} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest("GET", "http://127.0.0.1:17890"+path, nil))
		if rec.Code == http.StatusUnauthorized || rec.Code == http.StatusForbidden {
			t.Errorf("%s must open without a session: %d", path, rec.Code)
		}
	}
}

func TestStartSession(t *testing.T) {
	app := newTestApp(t)
	app.Token = testToken
	h := app.Handler()
	start := func(h http.Handler, token string) *httptest.ResponseRecorder {
		req := httptest.NewRequest("POST", "http://127.0.0.1:17890/api/session", strings.NewReader(`{"token":"`+token+`"}`))
		req.Header.Set("Origin", "http://127.0.0.1:17890")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}
	for _, token := range []string{"", "wrong", testToken[1:]} {
		if rec := start(h, token); rec.Code != http.StatusUnauthorized || len(rec.Result().Cookies()) != 0 {
			t.Errorf("token %q: got %d", token, rec.Code)
		}
	}
	if rec := start(newTestApp(t).Handler(), ""); rec.Code != http.StatusUnauthorized {
		t.Errorf("an app without a token must not accept an empty one: %d", rec.Code)
	}

	rec := start(h, testToken)
	cookies := rec.Result().Cookies()
	if rec.Code != http.StatusOK || len(cookies) != 1 {
		t.Fatalf("got %d, %d cookies", rec.Code, len(cookies))
	}
	c := cookies[0]
	if !c.HttpOnly || c.SameSite != http.SameSiteStrictMode || strings.Contains(c.Value, testToken) {
		t.Errorf("unsafe cookie: %+v", c)
	}
	req := httptest.NewRequest("GET", "http://127.0.0.1:17890/api/backups", nil)
	req.AddCookie(c)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Errorf("the cookie must open the API: %d %s", rec.Code, rec.Body.String())
	}
}

func TestHostAndOriginChecks(t *testing.T) {
	app := newTestApp(t)
	app.Token = testToken
	plain := app.Handler()
	dev := *app
	dev.DevOrigin = "http://localhost:5173"
	devHandler := dev.Handler()

	const post = "POST"
	for _, tc := range []struct {
		name, method, host, origin string
		want, wantDev              int
	}{
		{"own page", post, "127.0.0.1:17890", "http://127.0.0.1:17890", 200, 200},
		{"by name", post, "localhost:17890", "http://localhost:17890", 200, 200},
		{"ipv6", post, "[::1]:17890", "http://[::1]:17890", 200, 200},
		{"through a tunnel on another port", post, "127.0.0.1:9000", "http://127.0.0.1:9000", 200, 200},
		{"dev server", post, "127.0.0.1:17890", "http://localhost:5173", 403, 200},
		{"dev server by another name", post, "127.0.0.1:17890", "http://127.0.0.1:5173", 403, 403},
		{"other local port", post, "127.0.0.1:17890", "http://127.0.0.1:3000", 403, 403},
		{"other loopback name", post, "127.0.0.1:17890", "http://localhost:17890", 403, 403},
		{"other scheme", post, "127.0.0.1:17890", "https://127.0.0.1:17890", 403, 403},
		{"other site", post, "127.0.0.1:17890", "https://attacker.example", 403, 403},
		{"no origin", post, "127.0.0.1:17890", "", 403, 403},
		{"opaque origin", post, "127.0.0.1:17890", "null", 403, 403},
		{"read without origin", "GET", "127.0.0.1:17890", "", 200, 200},
		{"rebound name", "GET", "evil.com:17890", "", 403, 403},
		{"lookalike name", "GET", "127.0.0.1.evil.com", "", 403, 403},
		{"rebound name as own page", post, "evil.com:17890", "http://evil.com:17890", 403, 403},
		{"lan address", "GET", "192.168.1.50:17890", "", 403, 403},
		{"no host", "GET", "", "", 403, 403},
	} {
		for handler, want := range map[*http.Handler]int{&plain: tc.want, &devHandler: tc.wantDev} {
			path, body := "/api/backups", ""
			if tc.method == post {
				path, body = "/api/git/simulate", `{"input":"https://github.com/a/b"}`
			}
			req := httptest.NewRequest(tc.method, "http://127.0.0.1:17890"+path, strings.NewReader(body))
			req.Host = tc.host
			req.AddCookie(app.sessionCookie())
			if tc.origin != "" {
				req.Header.Set("Origin", tc.origin)
			}
			rec := httptest.NewRecorder()
			(*handler).ServeHTTP(rec, req)
			if rec.Code != want {
				t.Errorf("%s (dev server allowed: %v): got %d, want %d", tc.name, handler == &devHandler, rec.Code, want)
			}
		}
	}
}

func TestLoadToken(t *testing.T) {
	p, err := paths.Discover(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	load := func() string {
		t.Helper()
		token, err := LoadToken(p)
		if err != nil || !validToken.MatchString(token) {
			t.Fatalf("got a token of %d characters, %v", len(token), err)
		}
		return token
	}
	first := load()
	file := filepath.Join(p.StateDir, "session-token")
	if info, err := os.Stat(file); err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("token file: %v %v", info, err)
	}
	if load() != first {
		t.Error("the token must stay the same between starts")
	}
	if err := os.Chmod(file, 0o644); err != nil {
		t.Fatal(err)
	}
	second := load()
	if second == first {
		t.Error("a token others could read must be replaced")
	}
	if info, err := os.Stat(file); err != nil || info.Mode().Perm() != 0o600 {
		t.Errorf("token file: %v %v", info, err)
	}
	if err := os.WriteFile(file, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	if third := load(); third == second {
		t.Error("a damaged token must be replaced")
	}
	elsewhere := filepath.Join(t.TempDir(), "synced")
	if err := errors.Join(os.Rename(file, elsewhere), os.Symlink(elsewhere, file)); err != nil {
		t.Fatal(err)
	}
	before, _ := os.ReadFile(elsewhere)
	fourth := load()
	if info, err := os.Lstat(file); err != nil || !info.Mode().IsRegular() || load() != fourth {
		t.Errorf("a link must be replaced by a file: %v %v", info, err)
	}
	if after, _ := os.ReadFile(elsewhere); string(after) != string(before) {
		t.Error("the new token must not go where the link points")
	}
}
