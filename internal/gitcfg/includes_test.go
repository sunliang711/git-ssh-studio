package gitcfg

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestSimulateReportsPlainAndMissingDirectories(t *testing.T) {
	p, r := setupTestGitEnv(t)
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

func TestIncludeOrderAroundMainSettings(t *testing.T) {
	p, r := setupTestGitEnv(t)
	shared := writeConfig(t, filepath.Join(t.TempDir(), "dropbox", "common.gitconfig"),
		"[core]\n\teditor = nano\n[pull]\n\trebase = true\n")
	after := writeConfig(t, filepath.Join(p.HomeDir, ".gitconfig-override"), "[push]\n\tdefault = current\n")
	writeConfig(t, p.GitConfig, "[include]\n\tpath = "+shared+"\n[core]\n\teditor = nvim\n[push]\n\tdefault = simple\n[include]\n\tpath = "+after+"\n")

	ov, err := r.Overview()
	if err != nil {
		t.Fatal(err)
	}
	if len(ov.IncludeRules) != 2 || ov.IncludeRules[0].Path != shared || ov.IncludeRules[0].AfterMain ||
		ov.IncludeRules[1].Path != after || !ov.IncludeRules[1].AfterMain {
		t.Fatalf("unexpected include rules: %+v", ov.IncludeRules)
	}

	// New and changed settings must stay above the trailing [include], so it still wins.
	editFile(t, p.GitConfig,
		ConfigOp{Action: "set", Section: "push", Key: "default", Value: "upstream"},
		ConfigOp{Action: "set", Section: "push", Key: "followTags", Value: "true"},
		ConfigOp{Action: "set", Section: "alias", Key: "st", Value: "status"})
	for key, want := range map[string]string{
		"pull.rebase":     "true",    // only in the leading include
		"core.editor":     "nvim",    // the main file wins over the leading include
		"push.default":    "current", // the trailing include wins over the main file
		"push.followtags": "true",
		"alias.st":        "status",
	} {
		out, err := r.gitCmd(p.HomeDir, "config", "--get", key).Output()
		if got := strings.TrimSpace(string(out)); err != nil || got != want {
			t.Errorf("%s = %q, want %q (%v)", key, got, want, err)
		}
	}
}

func TestIncludeIfInsideIncludedFile(t *testing.T) {
	p, r := setupTestGitEnv(t)
	dir := t.TempDir()
	cond := "hasconfig:remote.*.url:git@acme.dev:*/**"
	identity := writeConfig(t, filepath.Join(dir, "acme-identity.gitconfig"), "[user]\n\temail = dev@acme.dev\n")
	shared := writeConfig(t, filepath.Join(dir, "common.gitconfig"), "[includeIf \""+cond+"\"]\n\tpath = "+identity+"\n")
	editFile(t, p.GitConfig, ConfigOp{Action: "set", Section: "include", Key: "path", Value: shared})

	ov, err := r.Overview()
	if err != nil {
		t.Fatal(err)
	}
	var found *IncludeIfRule
	for i := range ov.IncludeIfRules {
		if ov.IncludeIfRules[i].Condition == cond {
			found = &ov.IncludeIfRules[i]
		}
	}
	if found == nil || found.SourceFile != shared || found.Identity.Email != "dev@acme.dev" {
		t.Fatalf("expected the rule to come from %s, got %+v", shared, found)
	}
	sim, err := r.Simulate("git@acme.dev:team/app.git")
	if err != nil {
		t.Fatal(err)
	}
	if sim.Effective.Email != "dev@acme.dev" {
		t.Fatalf("expected the nested identity to apply, got %q", sim.Effective.Email)
	}
}

func TestAllowedSignersReadThroughIncludedFile(t *testing.T) {
	p, r := setupTestGitEnv(t)
	dir := t.TempDir()
	signers := writeConfig(t, filepath.Join(dir, "allowed_signers"), "user@example.com ssh-ed25519 AAAAITestAllowed\n")
	shared := writeConfig(t, filepath.Join(dir, "common.gitconfig"), "[gpg \"ssh\"]\n\tallowedSignersFile = "+signers+"\n")
	editFile(t, p.GitConfig,
		ConfigOp{Action: "delete", Section: "gpg", Subsection: "ssh", Key: "allowedSignersFile"},
		ConfigOp{Action: "set", Section: "include", Key: "path", Value: shared})

	ov, err := r.Overview()
	if err != nil {
		t.Fatal(err)
	}
	if ov.Signing.AllowedSignersFile != signers {
		t.Fatalf("expected %q, got %q", signers, ov.Signing.AllowedSignersFile)
	}
	if len(ov.AllowedSigners) != 1 || ov.AllowedSigners[0].Principal != "user@example.com" {
		t.Fatalf("unexpected allowed signers: %+v", ov.AllowedSigners)
	}
}
