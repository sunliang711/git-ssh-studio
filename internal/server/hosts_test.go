package server

import (
	"encoding/json"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
)

func TestHostsListsComputersWithoutConnecting(t *testing.T) {
	app := newTestApp(t)
	writeTestFile(t, filepath.Join(app.Paths.HomeDir, ".ssh", "config"), "Include ~/.ssh/config.local\n", 0o600)
	writeTestFile(t, filepath.Join(app.Paths.HomeDir, ".ssh", "config.local"), `Host web db
	HostName 10.0.0.1
Host *.internal
	User me
Host github.com
	User git
Host work
	HostName gitlab.com
Host github.com.example.test
	HostName 10.0.0.2
Host web
	HostName 10.0.0.3
Host *
	User me
`, 0o600)
	// Nothing in PATH: connecting would fail.
	t.Setenv("PATH", t.TempDir())
	rec := httptest.NewRecorder()
	signedIn(app).ServeHTTP(rec, httptest.NewRequest("GET", "http://127.0.0.1:17890/api/hosts", nil))
	var body struct {
		Hosts []struct {
			Alias    string `json:"alias"`
			HostName string `json:"host_name"`
			Failure  any    `json:"failure"`
		} `json:"hosts"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || rec.Code != 200 {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
	var got []string
	for _, h := range body.Hosts {
		got = append(got, h.Alias+"="+h.HostName)
		if h.Failure != nil {
			t.Errorf("%s was contacted", h.Alias)
		}
	}
	if want := "web=10.0.0.1 github.com.example.test=10.0.0.2"; strings.Join(got, " ") != want {
		t.Errorf("got %v, want %s", got, want)
	}
}
