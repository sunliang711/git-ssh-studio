package gitcfg

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"git-ssh-studio/internal/paths"
	"git-ssh-studio/internal/safefs"
)

func setupTestGitEnv(t *testing.T) (*paths.Paths, *Reader, *Editor) {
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
	sfs := &safefs.Manager{
		BackupDir:       p.BackupDir,
		IsSensitivePath: p.IsSensitivePath,
	}
	r := &Reader{Paths: p}
	ed := &Editor{Paths: p, SafeFS: sfs, Reader: r}
	return p, r, ed
}

func TestOverviewAndSimulate(t *testing.T) {
	_, r, _ := setupTestGitEnv(t)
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

func TestSwitchSigningAndAllowedSignersSync(t *testing.T) {
	p, r, ed := setupTestGitEnv(t)

	// Switch to 1Password mode with dry run first.
	dry, err := ed.SwitchSigning(SwitchSigningRequest{
		Mode:               "1password",
		SigningKey:         "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAID/Hwxe0TXSM8AuSU++cnN/3gXeoiSSedPTixZTCvdjz",
		SyncAllowedSigners: true,
		DryRun:             true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if !dry.HasDiff || len(dry.Changes) != 2 {
		t.Fatalf("expected 2 diff changes in dry run, got %+v", dry)
	}

	// Apply for real.
	res, err := ed.SwitchSigning(SwitchSigningRequest{
		Mode:               "1password",
		SigningKey:         "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAID/Hwxe0TXSM8AuSU++cnN/3gXeoiSSedPTixZTCvdjz",
		SyncAllowedSigners: true,
		DryRun:             false,
	})
	if err != nil {
		t.Fatalf("apply SwitchSigning failed: %v", err)
	}
	if res.BackupID == "" {
		t.Fatal("expected BackupID")
	}

	ov, err := r.Overview()
	if err != nil {
		t.Fatal(err)
	}
	if ov.Signing.Mode != "1password" {
		t.Fatalf("expected 1password mode, got %q", ov.Signing.Mode)
	}
	rawGitconfig, _ := os.ReadFile(p.GitConfig)
	if !strings.Contains(string(rawGitconfig), "# 1. 使用1password进行签名") {
		t.Fatal("expected original comments in ~/.gitconfig to be preserved")
	}
	if len(ov.AllowedSigners) != 2 {
		t.Fatalf("expected 2 allowed_signers entries synced, got %d", len(ov.AllowedSigners))
	}

	// Switch back to local mode.
	_, err = ed.SwitchSigning(SwitchSigningRequest{
		Mode:   "local",
		DryRun: false,
	})
	if err != nil {
		t.Fatal(err)
	}
	ov2, _ := r.Overview()
	if ov2.Signing.Mode != "local" {
		t.Fatalf("expected local mode after switch back, got %q", ov2.Signing.Mode)
	}
}

func TestCredentialHelperCleanupAndIncludeIfUpsert(t *testing.T) {
	_, r, ed := setupTestGitEnv(t)

	_, err := ed.SetCredentialHelpers(CredentialHelpersRequest{
		Helpers: []string{"osxkeychain"},
	})
	if err != nil {
		t.Fatal(err)
	}
	ov, _ := r.Overview()
	var globalHelpers []string
	for _, h := range ov.CredentialHelpers {
		if h.Scope == "global" {
			globalHelpers = append(globalHelpers, h.Helper)
		}
	}
	if len(globalHelpers) != 1 || globalHelpers[0] != "osxkeychain" {
		t.Fatalf("unexpected global helpers: %+v", globalHelpers)
	}

	_, err = ed.UpsertIncludeIf(IncludeIfRequest{
		Condition: "gitdir:~/OSS/**",
		RawPath:   ".gitconfig-oss",
		Name:      "oss-user",
		Email:     "oss@example.com",
	})
	if err != nil {
		t.Fatal(err)
	}
	ov, _ = r.Overview()
	if len(ov.IncludeIfRules) != 4 {
		t.Fatalf("expected 4 includeIf rules, got %d", len(ov.IncludeIfRules))
	}

	_, err = ed.DeleteIncludeIf("gitdir:~/OSS/**", false)
	if err != nil {
		t.Fatal(err)
	}
	ov, _ = r.Overview()
	if len(ov.IncludeIfRules) != 3 {
		t.Fatalf("expected 3 includeIf rules after delete, got %d", len(ov.IncludeIfRules))
	}
}
