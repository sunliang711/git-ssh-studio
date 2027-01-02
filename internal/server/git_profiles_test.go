package server

import (
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"git-ssh-studio/internal/paths"
)

func TestGitProfileEndpoints(t *testing.T) {
	p, err := paths.Discover(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p.GitConfig, []byte("[user]\n\tname = demo\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	h := NewApp(p).Handler()
	for _, tc := range []struct {
		method, path, body string
		status             int
		contains           string
	}{
		{"GET", "", "", 200, `"machines":[]`},
		{"GET", "/import?machine=mac", "", 200, `"suggested":"common"`},
		{"POST", "/import", `{"machine":"mac","choices":{"user.name":"machine"}}`, 200, `"machine":"mac"`},
		{"POST", "/machines", `{"name":"mac"}`, 409, "同名"},
		{"POST", "/layer", `{"machine":"mac","revision":"old","content":""}`, 409, "变化"},
		{"POST", "/settings", `{"layers":[{"machine":"","revision":"old"}]}`, 409, "变化"},
		{"POST", "/layer", `{"machine":"nope","revision":""}`, 404, "nope"},
		{"GET", "/export?machine=mac", "", 200, `"filename":"gsctl-git-mac.zip"`},
		{"POST", "/target", `{"machine":"mac","alias":"-oProxyCommand=id"}`, 400, "别名"},
		{"POST", "/target", `{"machine":"mac","alias":""}`, 200, `"target":{"alias":"","status":"never"}`},
		{"POST", "/apply", `{"machine":"","dry_run":true}`, 400, "机器名称"},
		{"POST", "/apply", `{"machine":"mac","dry_run":true}`, 200, `"kind":"same"`},
		{"POST", "/apply", `{"machine":"mac","plan_id":"old"}`, 409, "重新预览"},
		{"DELETE", "/machines/mac", "", 200, `"machines":[]`},
	} {
		req := httptest.NewRequest(tc.method, "http://127.0.0.1:17890/api/git/profiles"+tc.path, strings.NewReader(tc.body))
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != tc.status || !strings.Contains(rec.Body.String(), tc.contains) {
			t.Errorf("%s %s: got %d %s", tc.method, tc.path, rec.Code, rec.Body.String())
		}
	}
}

func TestRenamingSSHHostUpdatesItsGitProfile(t *testing.T) {
	p, err := paths.Discover(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	h := NewApp(p).Handler()
	post := func(path, body string) string {
		t.Helper()
		req := httptest.NewRequest("POST", "http://127.0.0.1:17890"+path, strings.NewReader(body))
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != 200 {
			t.Fatalf("%s: %d %s", path, rec.Code, rec.Body.String())
		}
		return rec.Body.String()
	}
	post("/api/ssh/hosts", `{"aliases":["box"],"options":[{"key":"HostName","value":"10.0.0.1"}]}`)
	post("/api/git/profiles/machines", `{"name":"vps","alias":"box"}`)
	rename := `{"original_alias":"box","aliases":["server"],"options":[{"key":"HostName","value":"10.0.0.1"}],"dry_run":`
	if got := post("/api/ssh/hosts", rename+"true}"); !strings.Contains(got, "「vps」会跟着指向新名字 server") {
		t.Errorf("the preview must announce it: %s", got)
	}
	if got := post("/api/ssh/hosts", rename+"false}"); !strings.Contains(got, "「vps」已跟着指向新名字 server") {
		t.Errorf("the result must report it: %s", got)
	}
	req := httptest.NewRequest("GET", "http://127.0.0.1:17890/api/git/profiles", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if !strings.Contains(rec.Body.String(), `"target":{"alias":"server"`) {
		t.Errorf("the link did not follow: %s", rec.Body.String())
	}
}
