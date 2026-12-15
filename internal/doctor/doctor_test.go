package doctor

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"git-ssh-studio/internal/gitcfg"
	"git-ssh-studio/internal/paths"
	"git-ssh-studio/internal/sshcfg"
	"git-ssh-studio/internal/tunnel"
)

func TestDoctorDetectsRealPatterns(t *testing.T) {
	home := t.TempDir()
	sshDir := filepath.Join(home, ".ssh")
	if err := os.MkdirAll(sshDir, 0o700); err != nil {
		t.Fatal(err)
	}
	gitconfig := `[user]
	name = eagle
	email = eagle@example.com
	signingkey = ~/.ssh/id_ed25519
[commit]
	gpgsign = true
[gpg]
	format = ssh
[includeIf "hasconfig:remote.*.url:git@gitlab.finex18.com:**"]
	path = .gitconfig-work
[credential]
	helper = cache
[credential]
	helper = store
`
	if err := os.WriteFile(filepath.Join(home, ".gitconfig"), []byte(gitconfig), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(sshDir, "id_ed25519.pub"), []byte("ssh-ed25519 AAAATest test\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(sshDir, "config"), []byte("Include ~/.ssh/config.local\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(sshDir, "local"), []byte("Host *\n  ServerAliveInterval 60\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	p, err := paths.Discover(home)
	if err != nil {
		t.Fatal(err)
	}
	runner := &Runner{
		Paths:  p,
		Git:    &gitcfg.Reader{Paths: p},
		SSH:    &sshcfg.Reader{Paths: p},
		Tunnel: &tunnel.Manager{Paths: p},
	}
	rep, err := runner.Run()
	if err != nil {
		t.Fatal(err)
	}

	foundWildmatchWarn := false
	foundOrphanWarn := false
	for _, c := range rep.Checks {
		if c.ID == "git-includeif-wildmatch" && c.Status == "warn" {
			if !strings.Contains(c.Suggestion, ":*/**") {
				t.Fatalf("expected :*/** suggestion, got %q", c.Suggestion)
			}
			foundWildmatchWarn = true
		}
		if c.ID == "ssh-orphan-legacy_local" && c.Status == "warn" {
			foundOrphanWarn = true
		}
	}
	if !foundWildmatchWarn || !foundOrphanWarn {
		t.Fatalf("expected wildmatch & orphan warnings, got %+v", rep.Checks)
	}
}
