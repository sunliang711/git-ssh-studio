package gitcfg

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

const orderTestConfig = `[user]
	name = Default
	email = default@example.com

# work identity
[includeIf "gitdir:~/Work/"]
	path = ~/.gitconfig-work
[core]
	editor = vim
`

// setupIdentityRepo writes a default config plus a work identity and returns a repo using it.
func setupIdentityRepo(t *testing.T, home, workConfig string) (repo string) {
	t.Helper()
	repo = filepath.Join(home, "Work", "app")
	for path, content := range map[string]string{
		filepath.Join(home, ".gitconfig"):      orderTestConfig,
		filepath.Join(home, ".gitconfig-work"): workConfig,
	} {
		if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.MkdirAll(repo, 0o755); err != nil {
		t.Fatal(err)
	}
	if out, err := exec.Command("git", "init", "-q", repo).CombinedOutput(); err != nil {
		t.Fatalf("git init: %s", out)
	}
	return repo
}

func TestNewDefaultsDoNotOverrideIdentities(t *testing.T) {
	p, r, ed := setupTestGitEnv(t)
	repo := setupIdentityRepo(t, p.HomeDir,
		"[commit]\n\tgpgsign = false\n[core]\n\tpager = work-pager\n[http]\n\tproxy = http://work:1\n")

	_, err := ed.ApplyBatch(BatchRequest{
		IncludeIfs: []IncludeIfRequest{{Condition: "gitdir:~/OSS/", RawPath: "~/.gitconfig-oss"}},
		Configs: []UpdateConfigRequest{{Ops: []ConfigOp{
			// [core] only exists below the identity, [http] and [alias] do not exist at all.
			{Action: "set", Section: "core", Key: "pager", Value: "default-pager"},
			{Action: "replace_all", Section: "http", Key: "proxy", Values: []string{"http://default:1"}},
			{Action: "set", Section: "alias", Key: "st", Value: "status"},
			{Action: "set", Section: "core", Key: "editor", Value: "nano"},
		}}},
		Signing: []SwitchSigningRequest{{Mode: "1password", SigningKey: batchTestKey}},
	})
	if err != nil {
		t.Fatal(err)
	}

	got := readFile(t, p.GitConfig)
	for key, want := range map[string]string{
		"commit.gpgsign": "false",
		"core.pager":     "work-pager",
		"http.proxy":     "http://work:1",
		"alias.st":       "status",
		"core.editor":    "nano",
	} {
		out, err := r.gitCmd(repo, "config", "--get", key).Output()
		if err != nil || strings.TrimSpace(string(out)) != want {
			t.Errorf("%s = %q, want %q (%v)", key, strings.TrimSpace(string(out)), want, err)
		}
	}
	if !strings.Contains(got, "\n\n# work identity\n[includeIf \"gitdir:~/Work/\"]") {
		t.Errorf("the comment must stay attached to its includeIf block:\n%s", got)
	}
	if strings.Count(got, "editor =") != 1 {
		t.Errorf("an existing key must be edited in place:\n%s", got)
	}
	if strings.Index(got, "gitdir:~/OSS/") < strings.Index(got, "gitdir:~/Work/") {
		t.Errorf("new includeIf blocks go after existing ones:\n%s", got)
	}
}
