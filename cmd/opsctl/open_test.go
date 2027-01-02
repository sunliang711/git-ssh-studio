package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"ops-studio/internal/paths"
	"ops-studio/internal/server"
)

func TestFindSignInURL(t *testing.T) {
	p, err := paths.Discover(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := findSignInURL(p); err == nil || !strings.Contains(err.Error(), "没有在运行") {
		t.Errorf("nothing is running: %v", err)
	}

	app := server.NewApp(p)
	if app.Token, err = server.LoadToken(p); err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(app.Handler())
	defer srv.Close()
	forget, err := rememberPage(p, srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	got, err := findSignInURL(p)
	if err != nil {
		t.Fatal(err)
	}
	token, ok := strings.CutPrefix(got, srv.URL+"/#session=")
	if !ok {
		t.Fatal("the address does not lead to the page")
	}
	req, _ := http.NewRequest("POST", srv.URL+"/api/session", strings.NewReader(`{"token":"`+token+`"}`))
	req.Header.Set("Origin", srv.URL)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	_ = res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Errorf("the token in the address is refused: %d", res.StatusCode)
	}

	// A page that was started later and is gone, with or without cleaning up, must not hide this one.
	for _, later := range []string{"http://127.0.0.1:1", "http://127.0.0.1:2"} {
		forgetLater, err := rememberPage(p, later)
		if err != nil {
			t.Fatal(err)
		}
		if again, err := findSignInURL(p); err != nil || again != got {
			t.Errorf("the running page is not found next to %s: %v", later, err)
		}
		if later == "http://127.0.0.1:2" {
			forgetLater()
		}
	}
	// Neither must another program that took over the port of one that was killed.
	for name, other := range map[string]http.HandlerFunc{
		"any answer": func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte(`{"status":"ok"}`)) },
		"redirect":   func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, srv.URL+r.URL.Path, http.StatusFound) },
	} {
		impostor := httptest.NewServer(other)
		forgetOther, err := rememberPage(p, impostor.URL)
		if err != nil {
			t.Fatal(err)
		}
		if again, err := findSignInURL(p); err != nil || again != got {
			t.Errorf("%s: the token must only go to opsctl: %v", name, err)
		}
		forgetOther()
		impostor.Close()
	}
	// The running opsctl does not know a token that is made now.
	file := filepath.Join(p.StateDir, "session-token")
	if err := os.Chmod(file, 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := findSignInURL(p); err == nil || !strings.Contains(err.Error(), "重新启动") {
		t.Errorf("got %v", err)
	}
	if raw, _ := os.ReadFile(file); strings.TrimSpace(string(raw)) != token {
		t.Error("looking for the page must not replace the token")
	}
	if err := os.Chmod(file, 0o600); err != nil {
		t.Fatal(err)
	}
	if pages, _ := savedPages(p); !slices.Equal(pages, []string{srv.URL, "http://127.0.0.1:1"}) {
		t.Errorf("got %v", pages)
	}
	forget()
	if _, err := findSignInURL(p); err == nil {
		t.Error("nothing is running any more")
	}
}
