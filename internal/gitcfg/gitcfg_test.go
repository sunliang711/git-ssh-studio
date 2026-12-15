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

	// Renaming an includeIf condition (e.g. fixing :** -> :*/**) must edit the header in place.
	_, err = ed.UpsertIncludeIf(IncludeIfRequest{
		OriginalCondition: "hasconfig:remote.*.url:git@gitlab.finex18.com:**",
		Condition:         "hasconfig:remote.*.url:git@gitlab.finex18.com:*/**",
		RawPath:           ".gitconfig-work",
		Name:              "eagle.sun",
		Email:             "eagle.sun@finex.com",
	})
	if err != nil {
		t.Fatalf("in-place rename includeIf failed: %v", err)
	}
	rawBytes, _ := os.ReadFile(ed.Paths.GitConfig)
	rawStr := string(rawBytes)
	fixedIdx := strings.Index(rawStr, `[includeIf "hasconfig:remote.*.url:git@gitlab.finex18.com:*/**"]`)
	credIdx := strings.Index(rawStr, `[credential]`)
	if fixedIdx < 0 || credIdx < 0 || fixedIdx > credIdx {
		t.Fatalf("expected renamed includeIf to stay in place before [credential], got:\n%s", rawStr)
	}
}

func TestGenericUpdateConfigAndSubfile(t *testing.T) {
	p, r, ed := setupTestGitEnv(t)

	// 1. Batch set global items, per-host proxy, alias with special chars, url rewrite, safe.directory, and include.
	res, err := ed.UpdateConfig(UpdateConfigRequest{
		Summary: "modular update",
		Ops: []ConfigOp{
			{Action: "set", Section: "init", Key: "defaultBranch", Value: "main"},
			{Action: "set", Section: "core", Key: "quotepath", Value: "false"},
			{Action: "set", Section: "http", Subsection: "https://github.com", Key: "proxy", Value: "http://127.0.0.1:7890"},
			{Action: "set", Section: "alias", Key: "lg", Value: `log --oneline --graph --format="%h %s #tag"`},
			{Action: "replace_all", Section: "url", Subsection: "git@github.com:", Key: "insteadOf", Values: []string{"https://github.com/"}},
			{Action: "replace_all", Section: "safe", Key: "directory", Values: []string{"/opt/repo-a", "/opt/repo-b"}},
			{Action: "replace_all", Section: "include", Key: "path", Values: []string{".gitconfig-common"}},
		},
		DryRun: false,
	})
	if err != nil {
		t.Fatalf("UpdateConfig failed: %v", err)
	}
	if !res.HasDiff || res.BackupID == "" {
		t.Fatalf("expected diff and backup, got %+v", res)
	}

	ov, err := r.Overview()
	if err != nil {
		t.Fatalf("Overview failed: %v", err)
	}
	if len(ov.GlobalConfig.Entries) == 0 {
		t.Fatal("expected GlobalConfig.Entries to be populated")
	}
	if len(ov.IncludeRules) != 1 || ov.IncludeRules[0].RawPath != ".gitconfig-common" {
		t.Fatalf("expected 1 include rule, got %+v", ov.IncludeRules)
	}

	foundProxy := false
	foundAlias := false
	safeDirs := 0
	for _, entry := range ov.GlobalConfig.Entries {
		if entry.Section == "http" && entry.Subsection == "https://github.com" && entry.Key == "proxy" && entry.Value == "http://127.0.0.1:7890" {
			foundProxy = true
		}
		if entry.Section == "alias" && entry.Key == "lg" && strings.Contains(entry.Value, "#tag") {
			foundAlias = true
		}
		if entry.Section == "safe" && entry.Key == "directory" {
			safeDirs++
		}
	}
	if !foundProxy || !foundAlias || safeDirs != 2 {
		t.Fatalf("unexpected parsed entries: proxy=%v alias=%v safeDirs=%d entries=%+v", foundProxy, foundAlias, safeDirs, ov.GlobalConfig.Entries)
	}

	// 2. Delete key and verify empty section is pruned while preserving original comments.
	_, err = ed.UpdateConfig(UpdateConfigRequest{
		Ops: []ConfigOp{
			{Action: "delete", Section: "init", Key: "defaultBranch"},
		},
	})
	if err != nil {
		t.Fatalf("delete key failed: %v", err)
	}
	raw, _ := os.ReadFile(p.GitConfig)
	if strings.Contains(string(raw), "[init]") {
		t.Fatalf("expected emptied [init] section to be pruned:\n%s", string(raw))
	}
	if !strings.Contains(string(raw), "# 1. 使用1password进行签名") {
		t.Fatal("expected original comments to be preserved")
	}

	// 3. Edit includeIf sub-file generically.
	workPath := filepath.Join(p.HomeDir, ".gitconfig-work")
	_, err = ed.UpdateConfig(UpdateConfigRequest{
		TargetFile: workPath,
		Ops: []ConfigOp{
			{Action: "set", Section: "http", Key: "proxy", Value: "http://10.0.0.2:8080"},
		},
	})
	if err != nil {
		t.Fatalf("sub-file UpdateConfig failed: %v", err)
	}
	ov2, _ := r.Overview()
	foundWorkProxy := false
	for _, rule := range ov2.IncludeIfRules {
		if rule.Path == workPath {
			for _, e := range rule.Config.Entries {
				if e.Section == "http" && e.Key == "proxy" && e.Value == "http://10.0.0.2:8080" {
					foundWorkProxy = true
				}
			}
		}
	}
	if !foundWorkProxy {
		t.Fatal("expected sub-file http.proxy to appear in IncludeIfRules.Config.Entries")
	}

	// 4. Reject sensitive / out-of-home / ssh paths.
	for _, bad := range []string{"/etc/gitconfig", filepath.Join(p.SSHDir, "config"), filepath.Join(p.HomeDir, ".git-credentials")} {
		if _, err := ed.UpdateConfig(UpdateConfigRequest{
			TargetFile: bad,
			Ops:        []ConfigOp{{Action: "set", Section: "core", Key: "editor", Value: "vim"}},
			DryRun:     true,
		}); err == nil {
			t.Fatalf("expected path %q to be rejected", bad)
		}
	}
}
