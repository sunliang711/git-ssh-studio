package gitcfg

import (
	"os"
	"path/filepath"
	"testing"

	"git-ssh-studio/internal/paths"
)

func setupTestGitEnv(t *testing.T) (*paths.Paths, *Reader) {
	t.Helper()
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".ssh"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(home, ".config", "git"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(home, ".ssh", "id_ed25519.pub"), []byte("ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITestLocalKey M3Air\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	gitconfig := `[user]
	email = sunliang711@163.com
	name = sunliang711
	# 1. 使用1password进行签名
	#signingkey = ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAID/Hwxe0TXSM8AuSU++cnN/3gXeoiSSedPTixZTCvdjz
	signingkey = ~/.ssh/id_ed25519
[commit]
	gpgsign = true
[includeIf "hasconfig:remote.*.url:https://github.com/**"]
	path = .gitconfig-public
[includeIf "hasconfig:remote.*.url:https://gitlab.finex18.com/**"]
	path = .gitconfig-work
[includeIf "hasconfig:remote.*.url:git@gitlab.finex18.com:**"]
	path = .gitconfig-work
[credential]
	helper = cache
[credential]
	helper = store
[gpg]
	format = ssh
[gpg "ssh"]
	#program = /Applications/1Password.app/Contents/MacOS/op-ssh-sign
	allowedSignersFile = ` + filepath.Join(home, ".config", "git", "allowed_signers") + `
`
	if err := os.WriteFile(filepath.Join(home, ".gitconfig"), []byte(gitconfig), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(home, ".gitconfig-public"), []byte("[user]\n\tname = sunliang711\n\temail = sunliang711@163.com\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(home, ".gitconfig-work"), []byte("[user]\n\tname = eagle.sun\n\temail = eagle.sun@finex.com\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	p, err := paths.Discover(home)
	if err != nil {
		t.Fatal(err)
	}
	return p, &Reader{Paths: p}
}

func TestOverviewAndSimulate(t *testing.T) {
	_, r := setupTestGitEnv(t)
	ov, err := r.Overview()
	if err != nil {
		t.Fatalf("Overview failed: %v", err)
	}
	if ov.GlobalUser.Name != "sunliang711" || ov.Signing.Mode != "local" {
		t.Fatalf("unexpected overview: %+v", ov)
	}
	if len(ov.IncludeIfRules) != 3 {
		t.Fatalf("expected 3 includeIf rules, got %d", len(ov.IncludeIfRules))
	}
	if ov.Signing.CommentedOnePassKey == "" {
		t.Fatal("expected CommentedOnePassKey to be detected")
	}

	sim, err := r.Simulate("https://gitlab.finex18.com/team/repo.git")
	if err != nil {
		t.Fatalf("Simulate failed: %v", err)
	}
	if sim.Effective.Email != "eagle.sun@finex.com" {
		t.Fatalf("expected work email from includeIf, got %q", sim.Effective.Email)
	}
	// Note: scp-style `git@host:**` without a slash only matches single-segment paths in Git wildmatch.
	simBroken, err := r.Simulate("git@gitlab.finex18.com:team/repo.git")
	if err != nil {
		t.Fatalf("Simulate scp failed: %v", err)
	}
	if simBroken.Effective.Email != "sunliang711@163.com" {
		t.Fatalf("expected fallback global email for git@host:** without slash, got %q", simBroken.Effective.Email)
	}
}

// writeConfig writes a config file and returns its path.
func writeConfig(t *testing.T, path, content string) string {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func readFile(t *testing.T, path string) string {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

// editFile applies ops to a config file on disk and returns the new text.
func editFile(t *testing.T, path string, ops ...ConfigOp) string {
	t.Helper()
	updated, err := ApplyOps(readFile(t, path), ops)
	if err != nil {
		t.Fatal(err)
	}
	writeConfig(t, path, updated)
	return updated
}
