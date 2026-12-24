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
