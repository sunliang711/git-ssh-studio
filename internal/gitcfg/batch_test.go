package gitcfg

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

const batchTestKey = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBatchTestKey"

func readFile(t *testing.T, path string) string {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

func TestApplyBatchSavesSeveralFilesWithOneBackup(t *testing.T) {
	p, r, ed := setupTestGitEnv(t)
	before := readFile(t, p.GitConfig)
	ossPath := filepath.Join(p.HomeDir, ".gitconfig-oss")

	req := BatchRequest{
		DeleteIncludeIfs: []string{"hasconfig:remote.*.url:https://github.com/**"},
		IncludeIfs:       []IncludeIfRequest{{Condition: "gitdir:~/OSS/", RawPath: "~/.gitconfig-oss"}},
		Configs: []UpdateConfigRequest{
			{Ops: []ConfigOp{{Action: "set", Section: "init", Key: "defaultBranch", Value: "trunk"}}},
			{TargetFile: ossPath, Ops: []ConfigOp{{Action: "set", Section: "user", Key: "email", Value: "oss@example.com"}}},
		},
		Signing: []SwitchSigningRequest{{Mode: "1password", SigningKey: batchTestKey, SyncAllowedSigners: true}},
		DryRun:  true,
	}

	dry, err := ed.ApplyBatch(req)
	if err != nil {
		t.Fatal(err)
	}
	if !dry.HasDiff || len(dry.Changes) != 3 {
		t.Fatalf("expected ~/.gitconfig, the new sub-file and allowed_signers in one preview, got %+v", dry.Changes)
	}
	if readFile(t, p.GitConfig) != before {
		t.Fatal("dry run must not write anything")
	}

	req.DryRun = false
	res, err := ed.ApplyBatch(req)
	if err != nil {
		t.Fatal(err)
	}
	if res.BackupID == "" {
		t.Fatal("expected a single backup id")
	}

	ov, err := r.Overview()
	if err != nil {
		t.Fatal(err)
	}
	if ov.Signing.Mode != "1password" {
		t.Fatalf("signing mode not applied: %q", ov.Signing.Mode)
	}
	if got := readFile(t, p.GitConfig); !strings.Contains(got, "defaultBranch = trunk") || strings.Contains(got, "https://github.com/**") {
		t.Fatalf("config op or rule deletion missing:\n%s", got)
	}
	if got := readFile(t, ossPath); !strings.Contains(got, "email = oss@example.com") {
		t.Fatalf("new sub-file not written:\n%s", got)
	}
	// The identity created in this same batch must be covered by the signer sync.
	found := false
	for _, s := range ov.AllowedSigners {
		found = found || s.Principal == "oss@example.com"
	}
	if !found {
		t.Fatalf("new email missing from allowed_signers: %+v", ov.AllowedSigners)
	}
}

func TestApplyBatchManualSignersWinOverSync(t *testing.T) {
	_, r, ed := setupTestGitEnv(t)
	_, err := ed.ApplyBatch(BatchRequest{
		Signing: []SwitchSigningRequest{{Mode: "1password", SigningKey: batchTestKey, SyncAllowedSigners: true}},
		AllowedSigners: &AllowedSignersRequest{Entries: []AllowedSigner{
			{Principal: "only@example.com", KeyType: "ssh-ed25519", PublicKey: "AAAAManual"},
		}},
	})
	if err != nil {
		t.Fatal(err)
	}
	ov, _ := r.Overview()
	if len(ov.AllowedSigners) != 1 || ov.AllowedSigners[0].Principal != "only@example.com" {
		t.Fatalf("manual list was overwritten: %+v", ov.AllowedSigners)
	}
}

func TestApplyBatchRejectsWholeBatchOnOneBadTarget(t *testing.T) {
	p, _, ed := setupTestGitEnv(t)
	before := readFile(t, p.GitConfig)
	_, err := ed.ApplyBatch(BatchRequest{Configs: []UpdateConfigRequest{
		{Ops: []ConfigOp{{Action: "set", Section: "core", Key: "editor", Value: "vim"}}},
		{TargetFile: "/etc/gitconfig", Ops: []ConfigOp{{Action: "set", Section: "core", Key: "editor", Value: "vim"}}},
	}})
	if err == nil {
		t.Fatal("expected a path outside home to be rejected")
	}
	if readFile(t, p.GitConfig) != before {
		t.Fatal("no file may change when part of the batch is invalid")
	}
	if _, err := ed.ApplyBatch(BatchRequest{}); err == nil {
		t.Fatal("expected an empty batch to be rejected")
	}
}

func TestSimulateReportsPlainAndMissingDirectories(t *testing.T) {
	p, r, _ := setupTestGitEnv(t)
	dir := filepath.Join(p.HomeDir, "plain")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	res, err := r.Simulate("~/plain")
	if err != nil {
		t.Fatal(err)
	}
	if res.InRepo {
		t.Fatal("a plain directory is not a repository")
	}
	if out, err := exec.Command("git", "init", "-q", dir).CombinedOutput(); err != nil {
		t.Fatalf("git init: %s", out)
	}
	if res, err = r.Simulate("~/plain"); err != nil || !res.InRepo {
		t.Fatalf("expected in_repo after git init, got %+v, %v", res, err)
	}
	if _, err := r.Simulate("~/does-not-exist"); err == nil {
		t.Fatal("a missing local path must not be treated as a remote URL")
	}
}

func TestApplyBatchIncludeOrderAndExternalPaths(t *testing.T) {
	p, r, ed := setupTestGitEnv(t)
	extDir := t.TempDir()
	extFile := filepath.Join(extDir, "dropbox", "common.gitconfig")
	localBase := filepath.Join(p.HomeDir, ".gitconfig-base")
	afterFile := filepath.Join(p.HomeDir, ".gitconfig-override")

	_, err := ed.ApplyBatch(BatchRequest{
		AllowExternalPaths: true,
		Configs: []UpdateConfigRequest{
			{TargetFile: extFile, Ops: []ConfigOp{
				{Action: "set", Section: "core", Key: "editor", Value: "nano"},
				{Action: "set", Section: "pull", Key: "rebase", Value: "true"},
			}},
			{TargetFile: localBase, Ops: []ConfigOp{
				{Action: "set", Section: "core", Key: "editor", Value: "vim"},
			}},
			{TargetFile: p.GitConfig, Ops: []ConfigOp{
				{Action: "set", Section: "core", Key: "editor", Value: "nvim"},
				{Action: "set", Section: "push", Key: "default", Value: "simple"},
			}},
			{TargetFile: afterFile, Ops: []ConfigOp{
				{Action: "set", Section: "push", Key: "default", Value: "current"},
			}},
		},
		IncludeOrder: &IncludeOrderRequest{
			BeforeMain: []string{extFile, localBase},
			AfterMain:  []string{afterFile},
		},
	})
	if err != nil {
		t.Fatal(err)
	}

	ov, err := r.Overview()
	if err != nil {
		t.Fatal(err)
	}
	if len(ov.IncludeRules) != 3 {
		t.Fatalf("expected 3 include rules, got %d", len(ov.IncludeRules))
	}
	if ov.IncludeRules[0].Path != extFile || ov.IncludeRules[0].AfterMain {
		t.Fatalf("unexpected first include: %+v", ov.IncludeRules[0])
	}
	if ov.IncludeRules[1].Path != localBase || ov.IncludeRules[1].AfterMain {
		t.Fatalf("unexpected second include: %+v", ov.IncludeRules[1])
	}
	if ov.IncludeRules[2].Path != afterFile || !ov.IncludeRules[2].AfterMain {
		t.Fatalf("unexpected after-main include: %+v", ov.IncludeRules[2])
	}

	repo := filepath.Join(p.HomeDir, "test-order-repo")
	if err := os.MkdirAll(repo, 0o755); err != nil {
		t.Fatal(err)
	}
	if out, err := exec.Command("git", "init", "-q", repo).CombinedOutput(); err != nil {
		t.Fatalf("git init: %s", out)
	}
	for key, want := range map[string]string{
		"pull.rebase":  "true",    // from extFile (before main)
		"core.editor":  "nvim",    // main overrides localBase and extFile
		"push.default": "current", // afterFile overrides main
	} {
		out, err := r.gitCmd(repo, "config", "--get", key).Output()
		if err != nil || strings.TrimSpace(string(out)) != want {
			t.Errorf("%s = %q, want %q (%v)", key, strings.TrimSpace(string(out)), want, err)
		}
	}

	// Subsequent edits to ~/.gitconfig must still land above the after-main [include].
	if _, err := ed.ApplyBatch(BatchRequest{
		Configs: []UpdateConfigRequest{{
			TargetFile: p.GitConfig,
			Ops:        []ConfigOp{{Action: "set", Section: "push", Key: "default", Value: "upstream"}},
		}},
	}); err != nil {
		t.Fatal(err)
	}
	out, err := r.gitCmd(repo, "config", "--get", "push.default").Output()
	if err != nil || strings.TrimSpace(string(out)) != "current" {
		t.Fatalf("after-main include must still override main after later edit, got %q (%v)", strings.TrimSpace(string(out)), err)
	}
}

func TestApplyBatchExternalPathsStillRejectsSystemAndSSH(t *testing.T) {
	p, _, ed := setupTestGitEnv(t)
	for _, bad := range []string{"/etc/gitconfig", filepath.Join(p.SSHDir, "config")} {
		_, err := ed.ApplyBatch(BatchRequest{
			AllowExternalPaths: true,
			Configs: []UpdateConfigRequest{{
				TargetFile: bad,
				Ops:        []ConfigOp{{Action: "set", Section: "core", Key: "editor", Value: "vim"}},
			}},
		})
		if err == nil {
			t.Fatalf("expected %s to be rejected even when AllowExternalPaths is true", bad)
		}
	}
}

func TestApplyBatchIncludeIfInIncludedFileAndMoveSource(t *testing.T) {
	p, r, ed := setupTestGitEnv(t)
	extDir := t.TempDir()
	sharedFile := filepath.Join(extDir, "common.gitconfig")
	identityFile := filepath.Join(extDir, "acme-identity.gitconfig")
	cond := "hasconfig:remote.*.url:git@acme.dev:*/**"

	_, err := ed.ApplyBatch(BatchRequest{
		AllowExternalPaths: true,
		IncludeOrder: &IncludeOrderRequest{
			AfterMain: []string{sharedFile},
		},
		IncludeIfs: []IncludeIfRequest{{
			Condition:  cond,
			RawPath:    identityFile,
			SourceFile: sharedFile,
			Name:       "Acme User",
			Email:      "dev@acme.dev",
		}},
	})
	if err != nil {
		t.Fatal(err)
	}

	ov, err := r.Overview()
	if err != nil {
		t.Fatal(err)
	}
	var found *IncludeIfRule
	for i := range ov.IncludeIfRules {
		if ov.IncludeIfRules[i].Condition == cond {
			found = &ov.IncludeIfRules[i]
			break
		}
	}
	if found == nil || found.SourceFile != sharedFile || found.Identity.Email != "dev@acme.dev" {
		t.Fatalf("expected includeIf from sharedFile, got %+v", found)
	}

	sim, err := r.Simulate("git@acme.dev:team/app.git")
	if err != nil {
		t.Fatal(err)
	}
	if sim.Effective.Email != "dev@acme.dev" {
		t.Fatalf("expected nested include -> includeIf email, got %q", sim.Effective.Email)
	}

	// Move the includeIf rule from sharedFile into ~/.gitconfig.
	if _, err := ed.ApplyBatch(BatchRequest{
		AllowExternalPaths: true,
		IncludeIfs: []IncludeIfRequest{{
			OriginalCondition:  cond,
			OriginalSourceFile: sharedFile,
			Condition:          cond,
			RawPath:            identityFile,
			SourceFile:         p.GitConfig,
		}},
	}); err != nil {
		t.Fatal(err)
	}
	if got := readFile(t, sharedFile); strings.Contains(got, cond) {
		t.Fatalf("includeIf rule should have been removed from sharedFile:\n%s", got)
	}
	if got := readFile(t, p.GitConfig); !strings.Contains(got, cond) {
		t.Fatalf("includeIf rule should have been moved into ~/.gitconfig:\n%s", got)
	}

	// Delete from ~/.gitconfig via DeleteIncludeIfRules.
	if _, err := ed.ApplyBatch(BatchRequest{
		DeleteIncludeIfRules: []DeleteIncludeIfRequest{{Condition: cond, SourceFile: p.GitConfig}},
	}); err != nil {
		t.Fatal(err)
	}
	if got := readFile(t, p.GitConfig); strings.Contains(got, cond) {
		t.Fatalf("includeIf rule should have been deleted:\n%s", got)
	}
}

func TestInspectConfigFile(t *testing.T) {
	p, r, _ := setupTestGitEnv(t)
	extDir := t.TempDir()
	shared := filepath.Join(extDir, "dropbox-common.gitconfig")
	if err := os.WriteFile(shared, []byte("[pull]\n\trebase = true\n[alias]\n\tst = status -sb\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	snap, err := r.InspectConfigFile(shared)
	if err != nil {
		t.Fatalf("InspectConfigFile failed: %v", err)
	}
	if !snap.Exists || len(snap.Entries) != 2 {
		t.Fatalf("expected existing file with 2 entries, got %+v", snap)
	}

	missing, err := r.InspectConfigFile(filepath.Join(extDir, "not-yet.gitconfig"))
	if err != nil {
		t.Fatalf("InspectConfigFile on missing path failed: %v", err)
	}
	if missing.Exists || len(missing.Entries) != 0 {
		t.Fatalf("expected missing snapshot, got %+v", missing)
	}

	badSyntax := filepath.Join(extDir, "bad.txt")
	if err := os.WriteFile(badSyntax, []byte("[broken\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := r.InspectConfigFile(badSyntax); err == nil {
		t.Fatal("expected invalid git config syntax to be rejected")
	}

	for _, bad := range []string{"/etc/gitconfig", filepath.Join(p.SSHDir, "config")} {
		if _, err := r.InspectConfigFile(bad); err == nil {
			t.Fatalf("expected %s to be rejected", bad)
		}
	}
}

func TestAllowedSignersResolvedFromIncludedFileAndExternalPath(t *testing.T) {
	p, r, ed := setupTestGitEnv(t)
	extDir := t.TempDir()
	sharedCfg := filepath.Join(extDir, "common.gitconfig")
	extSigners := filepath.Join(extDir, "allowed_signers")

	_, err := ed.ApplyBatch(BatchRequest{
		AllowExternalPaths: true,
		IncludeOrder:       &IncludeOrderRequest{BeforeMain: []string{sharedCfg}},
		Configs: []UpdateConfigRequest{
			{
				TargetFile: p.GitConfig,
				Ops: []ConfigOp{{
					Action:     "delete",
					Section:    "gpg",
					Subsection: "ssh",
					Key:        "allowedSignersFile",
				}},
			},
			{
				TargetFile: sharedCfg,
				Ops: []ConfigOp{{
					Action:     "set",
					Section:    "gpg",
					Subsection: "ssh",
					Key:        "allowedSignersFile",
					Value:      extSigners,
				}},
			},
		},
		AllowedSigners: &AllowedSignersRequest{
			FilePath: extSigners,
			Entries: []AllowedSigner{{
				Principal: "user@example.com",
				KeyType:   "ssh-ed25519",
				PublicKey: "AAAAC3NzaC1lZDI1NTE5AAAAITestAllowed",
			}},
		},
	})
	if err != nil {
		t.Fatal(err)
	}

	ov, err := r.Overview()
	if err != nil {
		t.Fatal(err)
	}
	if ov.Signing.AllowedSignersFile != extSigners {
		t.Fatalf("expected resolved allowedSignersFile %q, got %q", extSigners, ov.Signing.AllowedSignersFile)
	}
	if len(ov.AllowedSigners) != 1 || ov.AllowedSigners[0].Principal != "user@example.com" {
		t.Fatalf("expected 1 allowed signer from external file, got %+v", ov.AllowedSigners)
	}
}
