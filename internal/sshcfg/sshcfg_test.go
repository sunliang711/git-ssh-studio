package sshcfg

import (
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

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

func TestParseKnownHostConflict(t *testing.T) {
	conflictTxt := `@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@
@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @
@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@
The fingerprint for the ED25519 key sent by the remote host is
SHA256:Kt2e2m1k64zhcpX57yggB5aU5Go82MlSOCTF1f9OlQs.
Offending ED25519 key in /Users/demo/.ssh/known_hosts:14
Host key for [10.2.10.75]:2222 has changed and you have requested strict checking.
Host key verification failed.`

	c, ok := parseKnownHostConflict(conflictTxt, "10.2.10.75", "2222", "/Users/demo/.ssh/known_hosts")
	if !ok {
		t.Fatal("expected conflict to be parsed")
	}
	if c.Target != "[10.2.10.75]:2222" || c.Host != "10.2.10.75" || c.Port != "2222" {
		t.Fatalf("unexpected target/host/port: %+v", c)
	}
	if c.KnownHostFile != "/Users/demo/.ssh/known_hosts" || c.Line != 14 || c.KeyType != "ED25519" {
		t.Fatalf("unexpected file/line/type: %+v", c)
	}
	if c.RemoteFingerprint != "SHA256:Kt2e2m1k64zhcpX57yggB5aU5Go82MlSOCTF1f9OlQs" {
		t.Fatalf("unexpected fingerprint: %q", c.RemoteFingerprint)
	}

	unknownTxt := `No ED25519 host key is known for 127.0.0.1 and you have requested strict checking.
Host key verification failed.`
	if _, ok := parseKnownHostConflict(unknownTxt, "127.0.0.1", "22", "/Users/demo/.ssh/known_hosts"); ok {
		t.Fatal("unknown host without offending entry must not be reported as conflict")
	}
}

func TestScanAndCleanKnownHostConflicts(t *testing.T) {
	home := t.TempDir()
	sshDir := filepath.Join(home, ".ssh")
	if err := os.MkdirAll(sshDir, 0o700); err != nil {
		t.Fatal(err)
	}

	// Find a closed port for deterministic fast unreachable test.
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	closedPort := strings.Split(ln.Addr().String(), ":")[1]
	_ = ln.Close()

	// Check whether local sshd on 127.0.0.1:22 is running for real OpenSSH handshake test.
	conn, dialErr := net.DialTimeout("tcp", "127.0.0.1:22", 500*time.Millisecond)
	hasLocalSSHD := dialErr == nil
	if conn != nil {
		_ = conn.Close()
	}

	localCfgPath := filepath.Join(sshDir, "config.local")
	cfg := "Include " + localCfgPath + "\n"
	localCfg := `Host closed-box
    HostName 127.0.0.1
    Port ` + closedPort + `
    User nobody

Host devnull-box
    HostName 127.0.0.1
    User nobody
    UserKnownHostsFile /dev/null
`
	if hasLocalSSHD {
		localCfg += `
Host local-conflict
    HostName 127.0.0.1
    User nobody

Host local-conflict-dup
    HostName 127.0.0.1
    User nobody
`
	}
	if err := os.WriteFile(filepath.Join(sshDir, "config"), []byte(cfg), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(sshDir, "config.local"), []byte(localCfg), 0o600); err != nil {
		t.Fatal(err)
	}

	khPath := filepath.Join(sshDir, "known_hosts")
	if hasLocalSSHD {
		keyPath := filepath.Join(t.TempDir(), "fake_host_key")
		if out, err := exec.Command("ssh-keygen", "-t", "ed25519", "-N", "", "-f", keyPath).CombinedOutput(); err != nil {
			t.Fatalf("ssh-keygen failed: %v\n%s", err, string(out))
		}
		pubBytes, err := os.ReadFile(keyPath + ".pub")
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(khPath, []byte("127.0.0.1 "+strings.TrimSpace(string(pubBytes))+"\n"), 0o600); err != nil {
			t.Fatal(err)
		}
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

	// Reject arbitrary file path outside known_hosts*.
	if _, err := ed.CleanKnownHostInFile("127.0.0.1", "22", "/etc/passwd"); err == nil {
		t.Fatal("expected error for non-known_hosts path")
	}

	scanRes, err := r.ScanKnownHostConflicts()
	if err != nil {
		t.Fatalf("ScanKnownHostConflicts failed: %v", err)
	}
	if scanRes.Skipped != 1 {
		t.Fatalf("expected 1 skipped (/dev/null), got %d", scanRes.Skipped)
	}
	if scanRes.Unreachable != 1 || !slices.Contains(scanRes.UnreachableAliases, "closed-box") {
		t.Fatalf("expected closed-box unreachable, got %+v", scanRes)
	}

	if !hasLocalSSHD {
		t.Log("127.0.0.1:22 sshd not running; skipping live ssh conflict handshake assertions")
		return
	}

	if len(scanRes.Conflicts) != 1 {
		t.Fatalf("expected 1 deduplicated conflict, got %+v", scanRes.Conflicts)
	}
	c := scanRes.Conflicts[0]
	if c.Target != "127.0.0.1" || c.Line != 1 {
		t.Fatalf("unexpected conflict item: %+v", c)
	}
	if !slices.Contains(c.Aliases, "local-conflict") || !slices.Contains(c.Aliases, "local-conflict-dup") {
		t.Fatalf("expected both aliases grouped on conflict, got %+v", c.Aliases)
	}

	probe, err := r.ProbeHost("local-conflict")
	if err != nil {
		t.Fatalf("ProbeHost failed: %v", err)
	}
	if !probe.KnownHostConflict || probe.KnownHostTarget != "127.0.0.1" {
		t.Fatalf("expected ProbeHost to flag known_host_conflict, got %+v", probe)
	}

	if _, err := ed.CleanKnownHostInFile(c.Host, c.Port, c.KnownHostFile); err != nil {
		t.Fatalf("CleanKnownHostInFile failed: %v", err)
	}

	scanAfter, err := r.ScanKnownHostConflicts()
	if err != nil {
		t.Fatalf("second scan failed: %v", err)
	}
	if len(scanAfter.Conflicts) != 0 {
		t.Fatalf("expected 0 conflicts after cleanup, got %+v", scanAfter.Conflicts)
	}
}

func TestCleanKnownHostInFileConcurrent(t *testing.T) {
	home := t.TempDir()
	sshDir := filepath.Join(home, ".ssh")
	if err := os.MkdirAll(sshDir, 0o700); err != nil {
		t.Fatal(err)
	}

	keyPath := filepath.Join(t.TempDir(), "host_key")
	if out, err := exec.Command("ssh-keygen", "-t", "ed25519", "-N", "", "-f", keyPath).CombinedOutput(); err != nil {
		t.Fatalf("ssh-keygen failed: %v\n%s", err, string(out))
	}
	pubBytes, err := os.ReadFile(keyPath + ".pub")
	if err != nil {
		t.Fatal(err)
	}
	pub := strings.TrimSpace(string(pubBytes))

	type target struct {
		host string
		port string
	}
	targets := []target{
		{host: "10.0.0.1", port: "22"},
		{host: "10.0.0.2", port: "22"},
		{host: "njros.rustez.cc", port: "20000"},
		{host: "10.0.0.4", port: "2222"},
		{host: "10.0.0.5", port: "22"},
		{host: "10.0.0.6", port: "20000"},
	}

	var lines []string
	for _, tgt := range targets {
		lines = append(lines, fmt.Sprintf("%s %s", formatKnownHostTarget(tgt.host, tgt.port), pub))
	}
	khPath := filepath.Join(sshDir, "known_hosts")
	if err := os.WriteFile(khPath, []byte(strings.Join(lines, "\n")+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	p, err := paths.Discover(home)
	if err != nil {
		t.Fatal(err)
	}
	r := &Reader{Paths: p}
	ed := &Editor{
		Paths:  p,
		SafeFS: &safefs.Manager{BackupDir: p.BackupDir, IsSensitivePath: p.IsSensitivePath},
		Reader: r,
	}

	var wg sync.WaitGroup
	errs := make(chan error, len(targets))
	for _, tgt := range targets {
		wg.Add(1)
		go func(tgt target) {
			defer wg.Done()
			if _, err := ed.CleanKnownHostInFile(tgt.host, tgt.port, khPath); err != nil {
				errs <- fmt.Errorf("%s:%s: %w", tgt.host, tgt.port, err)
			}
		}(tgt)
	}
	wg.Wait()
	close(errs)

	for err := range errs {
		t.Fatal(err)
	}
	for _, tgt := range targets {
		if r.HasKnownHost(tgt.host, tgt.port) {
			t.Fatalf("expected %s:%s to be removed from known_hosts", tgt.host, tgt.port)
		}
	}
}

func TestScanKnownHostConflictsManyTargets(t *testing.T) {
	home := t.TempDir()
	sshDir := filepath.Join(home, ".ssh")
	if err := os.MkdirAll(sshDir, 0o700); err != nil {
		t.Fatal(err)
	}

	const totalTargets = 12
	ports := make([]string, totalTargets)
	for i := 0; i < totalTargets; i++ {
		ln, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		ports[i] = strings.Split(ln.Addr().String(), ":")[1]
		_ = ln.Close()
	}

	localCfgPath := filepath.Join(sshDir, "config.local")
	var sb strings.Builder
	for i, port := range ports {
		fmt.Fprintf(&sb, "Host box-%02d\n    HostName 127.0.0.1\n    Port %s\n    User nobody\n\n", i, port)
	}
	// Duplicate target sharing ports[0] to verify deterministic deduplication after parallel ResolveHost.
	fmt.Fprintf(&sb, "Host box-dup\n    HostName 127.0.0.1\n    Port %s\n    User nobody\n\n", ports[0])

	if err := os.WriteFile(filepath.Join(sshDir, "config"), []byte("Include "+localCfgPath+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(localCfgPath, []byte(sb.String()), 0o600); err != nil {
		t.Fatal(err)
	}

	p, err := paths.Discover(home)
	if err != nil {
		t.Fatal(err)
	}
	r := &Reader{Paths: p}

	res, err := r.ScanKnownHostConflicts()
	if err != nil {
		t.Fatalf("ScanKnownHostConflicts failed: %v", err)
	}
	if res.ScannedHosts != totalTargets+1 {
		t.Fatalf("expected ScannedHosts=%d, got %d", totalTargets+1, res.ScannedHosts)
	}
	if res.CheckedTargets != totalTargets {
		t.Fatalf("expected CheckedTargets=%d, got %d", totalTargets, res.CheckedTargets)
	}
	if res.Unreachable != totalTargets {
		t.Fatalf("expected Unreachable=%d, got %d", totalTargets, res.Unreachable)
	}
	if slices.Contains(res.UnreachableAliases, "box-dup") {
		t.Fatalf("expected box-00 to remain primaryAlias over box-dup, got %v", res.UnreachableAliases)
	}
}

func TestUpsertPreservesSectionBannersAfterWildcardHost(t *testing.T) {
	p, _, ed := setupTestSSHEnv(t)

	initial := `Host *
    ServerAliveInterval 60
    ServerAliveCountMax 3

#######################################
# home hosts
Host shroslan
    HostName 10.1.1.1
    User userxx1

Host macmini
    HostName 10.1.1.164
    User eagle

#######################################
# chief hosts
Host frp200
    HostName 10.2.1.200
    User root

Host shros
    HostName shros.rustez.cc
    User userxx1
    Port 20000
`
	if err := os.WriteFile(p.InitSharedSSHConfig, []byte(initial), 0o644); err != nil {
		t.Fatal(err)
	}

	res, err := ed.UpsertHost(UpsertHostRequest{
		OriginalAlias: "shros",
		OriginalFile:  p.InitSharedSSHConfig,
		TargetFile:    p.InitSharedSSHConfig,
		Aliases:       []string{"shros"},
		Group:         "chief hosts",
		Options: []HostOption{
			{Key: "HostName", Value: "shros.rustez.cc"},
			{Key: "User", Value: "userxx1"},
			{Key: "Port", Value: "20000"},
			{Key: "ProxyJump", Value: "aliyun"},
		},
		DryRun: true,
	})
	if err != nil {
		t.Fatalf("UpsertHost dry-run failed: %v", err)
	}
	if len(res.Changes) != 1 {
		t.Fatalf("expected 1 file change, got %d", len(res.Changes))
	}

	expected := `Host *
    ServerAliveInterval 60
    ServerAliveCountMax 3

#######################################
# home hosts
Host shroslan
    HostName 10.1.1.1
    User userxx1

Host macmini
    HostName 10.1.1.164
    User eagle

#######################################
# chief hosts
Host frp200
    HostName 10.2.1.200
    User root

Host shros
    HostName shros.rustez.cc
    User userxx1
    Port 20000
    ProxyJump aliyun
`
	if res.Changes[0].NewContent != expected {
		t.Fatalf("unexpected rendered config:\n--- got ---\n%s\n--- want ---\n%s", res.Changes[0].NewContent, expected)
	}
}

func TestDeleteFirstHostInGroupKeepsSectionBanner(t *testing.T) {
	p, _, ed := setupTestSSHEnv(t)

	initial := `Host *
    ServerAliveInterval 60

#######################################
# home hosts
Host shroslan
    HostName 10.1.1.1

Host macmini
    HostName 10.1.1.164
`
	if err := os.WriteFile(p.InitSharedSSHConfig, []byte(initial), 0o644); err != nil {
		t.Fatal(err)
	}

	res, err := ed.DeleteHost(DeleteHostRequest{
		File:   p.InitSharedSSHConfig,
		Alias:  "shroslan",
		DryRun: true,
	})
	if err != nil {
		t.Fatalf("DeleteHost failed: %v", err)
	}

	expected := `Host *
    ServerAliveInterval 60

#######################################
# home hosts
Host macmini
    HostName 10.1.1.164
`
	if res.Changes[0].NewContent != expected {
		t.Fatalf("unexpected rendered config after delete:\n--- got ---\n%s\n--- want ---\n%s", res.Changes[0].NewContent, expected)
	}
}
