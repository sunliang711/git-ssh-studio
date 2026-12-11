package sshcfg

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"git-ssh-studio/internal/paths"
	"git-ssh-studio/internal/safefs"
)

func setupTestSSHEnv(t *testing.T) (*paths.Paths, *Reader, *Editor) {
	t.Helper()
	home := t.TempDir()
	sshDir := filepath.Join(home, ".ssh")
	repoDir := filepath.Join(home, ".local", "apps", "init")
	sshRepoDir := filepath.Join(repoDir, "config", "ssh")
	if err := os.MkdirAll(sshDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(sshRepoDir, 0o755); err != nil {
		t.Fatal(err)
	}

	sharedConf := `# Shared SSH config
Host *
    ServerAliveInterval 60
    ServerAliveCountMax 3

##################################################
# home hosts
Host macmini
    HostName 10.1.1.164
    User eagle

##################################################
# chief hosts
Host frp200
    HostName 10.2.1.200
    User root
`
	sharedPath := filepath.Join(sshRepoDir, "shared.conf")
	localRepoPath := filepath.Join(sshRepoDir, "local.conf")
	if err := os.WriteFile(sharedPath, []byte(sharedConf), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(repoDir, ".gitignore"), []byte("/config/ssh/local.conf\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	runGit(t, repoDir, "init")
	runGit(t, repoDir, "add", ".gitignore", "config/ssh/shared.conf")

	wrapper := "# managed-by: init/sshconfig\n" +
		"Include " + localRepoPath + "\n" +
		"Include ~/.ssh/config.local\n" +
		"Include " + sharedPath + "\n"
	if err := os.WriteFile(filepath.Join(sshDir, "config"), []byte(wrapper), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(sshDir, "local"), []byte("Host *\n  IdentityAgent \"~/Library/Group Containers/2BUA8C4S2C.com.1password/t/agent.sock\"\n"), 0o600); err != nil {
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

func TestOverviewResolveAndOrphans(t *testing.T) {
	p, r, _ := setupTestSSHEnv(t)
	ov, err := r.Overview()
	if err != nil {
		t.Fatal(err)
	}
	if ov.DefaultLocalFile != filepath.Join(p.SSHDir, "config.local") {
		t.Fatalf("unexpected default local file: %q", ov.DefaultLocalFile)
	}
	if len(ov.OrphanFiles) != 1 || ov.OrphanFiles[0].Kind != "legacy_local" {
		t.Fatalf("expected legacy_local orphan, got %+v", ov.OrphanFiles)
	}
	if len(ov.Hosts) != 3 { // Host *, macmini, frp200
		t.Fatalf("expected 3 host blocks, got %d", len(ov.Hosts))
	}

	res, err := r.ResolveHost("macmini")
	if err != nil {
		t.Fatalf("ResolveHost failed: %v", err)
	}
	if res.HostName != "10.1.1.164" || res.User != "eagle" || res.ServerAliveInterval != "60" {
		t.Fatalf("unexpected resolved result: %+v", res)
	}
}

func TestUpsertMoveDeleteAndPreserveComments(t *testing.T) {
	p, r, ed := setupTestSSHEnv(t)

	// Add a new local host (defaults to ~/.ssh/config.local).
	res, err := ed.UpsertHost(UpsertHostRequest{
		TargetFile: p.DefaultLocalSSHConfig,
		Aliases:    []string{"mybox"},
		Options: []HostOption{
			{Key: "HostName", Value: "192.168.1.50"},
			{Key: "User", Value: "ubuntu"},
			{Key: "Port", Value: "2222"},
		},
	})
	if err != nil {
		t.Fatalf("UpsertHost failed: %v", err)
	}
	if res.BackupID == "" {
		t.Fatal("expected backup ID")
	}

	resolved, err := r.ResolveHost("mybox")
	if err != nil {
		t.Fatal(err)
	}
	if resolved.HostName != "192.168.1.50" || resolved.Port != "2222" {
		t.Fatalf("unexpected resolved mybox: %+v", resolved)
	}

	// Move mybox from local config.local to shared.conf under "home hosts".
	_, err = ed.MoveHost(MoveHostRequest{
		FromFile: p.DefaultLocalSSHConfig,
		ToFile:   p.InitSharedSSHConfig,
		Alias:    "mybox",
		Group:    "home hosts",
	})
	if err != nil {
		t.Fatalf("MoveHost failed: %v", err)
	}
	sharedRaw, _ := os.ReadFile(p.InitSharedSSHConfig)
	if !strings.Contains(string(sharedRaw), "# home hosts") || !strings.Contains(string(sharedRaw), "Host mybox") {
		t.Fatalf("shared.conf missing comment or moved host:\n%s", string(sharedRaw))
	}
	localRaw, _ := os.ReadFile(p.DefaultLocalSSHConfig)
	if strings.Contains(string(localRaw), "Host mybox") {
		t.Fatalf("config.local should no longer contain mybox:\n%s", string(localRaw))
	}

	// Delete mybox from shared.conf.
	_, err = ed.DeleteHost(DeleteHostRequest{
		File:  p.InitSharedSSHConfig,
		Alias: "mybox",
	})
	if err != nil {
		t.Fatalf("DeleteHost failed: %v", err)
	}
	sharedAfter, _ := os.ReadFile(p.InitSharedSSHConfig)
	if strings.Contains(string(sharedAfter), "Host mybox") {
		t.Fatal("mybox should be deleted from shared.conf")
	}
}

func TestMigrateLegacyLocalAndOrbStack(t *testing.T) {
	p, r, ed := setupTestSSHEnv(t)

	_, err := ed.MigrateLegacyLocal(MigrateLegacyLocalRequest{})
	if err != nil {
		t.Fatalf("MigrateLegacyLocal failed: %v", err)
	}
	raw, _ := os.ReadFile(p.DefaultLocalSSHConfig)
	if !strings.Contains(string(raw), "IdentityAgent") {
		t.Fatalf("expected IdentityAgent in config.local, got:\n%s", string(raw))
	}

	// Create fake OrbStack config and include it.
	if err := os.MkdirAll(filepath.Dir(p.OrbStackSSHConfig), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p.OrbStackSSHConfig, []byte("Host orb\n  HostName 127.0.0.1\n  Port 32222\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := ed.EnableOrbStack(EnableOrbStackRequest{}); err != nil {
		t.Fatalf("EnableOrbStack failed: %v", err)
	}
	ov, err := r.Overview()
	if err != nil {
		t.Fatal(err)
	}
	foundOrb := false
	for _, h := range ov.Hosts {
		if h.PrimaryAlias == "orb" {
			foundOrb = true
		}
	}
	if !foundOrb {
		t.Fatal("expected orb host from nested Include ~/.orbstack/ssh/config")
	}
}

func runGit(t *testing.T, dir string, args ...string) {
	t.Helper()
	cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git %v failed: %v\n%s", args, err, string(out))
	}
}
