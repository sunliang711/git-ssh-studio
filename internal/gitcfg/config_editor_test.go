package gitcfg

import (
	"strings"
	"testing"
)

func TestApplyOpsWritesSettingsGitReadsBack(t *testing.T) {
	p, r := setupTestGitEnv(t)
	alias := `log --oneline --graph --format="%h %s #tag"`
	editFile(t, p.GitConfig,
		ConfigOp{Action: "set", Section: "init", Key: "defaultBranch", Value: "main"},
		ConfigOp{Action: "set", Section: "http", Subsection: "https://github.com", Key: "proxy", Value: "http://127.0.0.1:7890"},
		ConfigOp{Action: "set", Section: "alias", Key: "lg", Value: alias},
		ConfigOp{Action: "replace_all", Section: "safe", Key: "directory", Values: []string{"/opt/repo-a", "/opt/repo-b"}},
		ConfigOp{Action: "replace_all", Section: "credential", Key: "helper", Values: []string{"osxkeychain"}},
	)

	values := map[string][]string{}
	for _, e := range r.ReadConfigFile(p.GitConfig).Entries {
		id := strings.Join([]string{e.Section, e.Subsection, e.Key}, "|")
		values[id] = append(values[id], e.Value)
	}
	for id, want := range map[string]string{
		"init||defaultbranch":           "main",
		"http|https://github.com|proxy": "http://127.0.0.1:7890",
		"alias||lg":                     alias,
		"safe||directory":               "/opt/repo-a,/opt/repo-b",
		"credential||helper":            "osxkeychain",
	} {
		if got := strings.Join(values[id], ","); got != want {
			t.Errorf("%s = %q, want %q", id, got, want)
		}
	}

	got := editFile(t, p.GitConfig, ConfigOp{Action: "delete", Section: "init", Key: "defaultBranch"})
	if strings.Contains(got, "[init]") {
		t.Errorf("an emptied section must be removed:\n%s", got)
	}
	if !strings.Contains(got, "# 1. 使用1password进行签名") {
		t.Errorf("comments must be kept:\n%s", got)
	}
}

func TestSigningOpsSwitchMode(t *testing.T) {
	p, r := setupTestGitEnv(t)
	for _, tc := range []struct{ mode, key, wantKey string }{
		{"1password", "ssh-ed25519 AAAAITestOnePassword", "ssh-ed25519 AAAAITestOnePassword"},
		{"local", "~/.ssh/id_ed25519", "~/.ssh/id_ed25519"},
		{"local", "", "~/.ssh/id_ed25519"}, // an empty key is left alone
		{"disabled", "", "~/.ssh/id_ed25519"},
	} {
		ops, err := SigningOps(SwitchSigningRequest{Mode: tc.mode, SigningKey: tc.key}, "/opt/op-ssh-sign")
		if err != nil {
			t.Fatal(err)
		}
		editFile(t, p.GitConfig, ops...)
		ov, err := r.Overview()
		if err != nil {
			t.Fatal(err)
		}
		if ov.Signing.Mode != tc.mode || ov.Signing.SigningKey != tc.wantKey {
			t.Errorf("after %+v: mode %q, key %q", tc, ov.Signing.Mode, ov.Signing.SigningKey)
		}
	}
	if _, err := SigningOps(SwitchSigningRequest{Mode: "other"}, ""); err == nil {
		t.Error("an unknown mode must be rejected")
	}
}
