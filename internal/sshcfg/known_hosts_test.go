package sshcfg

import (
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"ops-studio/internal/paths"
	"ops-studio/internal/safefs"
)

func generateTestHostPubKey(t *testing.T, dir, name string) (pubLine, fingerprint string) {
	t.Helper()
	keyPath := filepath.Join(dir, name)
	if out, err := exec.Command("ssh-keygen", "-t", "ed25519", "-N", "", "-f", keyPath).CombinedOutput(); err != nil {
		t.Fatalf("ssh-keygen failed: %v\n%s", err, string(out))
	}
	pubBytes, err := os.ReadFile(keyPath + ".pub")
	if err != nil {
		t.Fatal(err)
	}
	pubLine = strings.TrimSpace(string(pubBytes))
	_, fp, _, err := fingerprintKnownHostFile(keyPath + ".pub")
	if err != nil {
		t.Fatal(err)
	}
	return pubLine, fp
}

func TestInspectAndTrustKnownHost(t *testing.T) {
	bin := t.TempDir()
	keyDir := t.TempDir()
	pub1, fp1 := generateTestHostPubKey(t, keyDir, "host1")
	pub2, fp2 := generateTestHostPubKey(t, keyDir, "host2")

	home := t.TempDir()
	sshDir := filepath.Join(home, ".ssh")
	if err := os.MkdirAll(sshDir, 0o700); err != nil {
		t.Fatal(err)
	}
	cfgPath := filepath.Join(sshDir, "config")
	cfg := `Host demo
    HostName 10.2.10.88
    Port 2222
    User ops

Host no-kh
    HostName 10.2.10.89
    User ops
    UserKnownHostsFile /dev/null
`
	if err := os.WriteFile(cfgPath, []byte(cfg), 0o600); err != nil {
		t.Fatal(err)
	}

	activePubFile := filepath.Join(keyDir, "active_pub")
	if err := os.WriteFile(activePubFile, []byte(pub1), 0o600); err != nil {
		t.Fatal(err)
	}

	fakeSSH := `#!/bin/sh
ukhf=""
for arg in "$@"; do
  if [ "$arg" = -G ]; then
    # Delegate -G resolution values deterministically for test hosts.
    last=""
    for a in "$@"; do last="$a"; done
    if [ "$last" = "no-kh" ]; then
      printf 'hostname 10.2.10.89\nuser ops\nport 22\nuserknownhostsfile /dev/null\n'
    else
      printf 'hostname 10.2.10.88\nuser ops\nport 2222\nuserknownhostsfile %s/known_hosts\n' "` + sshDir + `"
    fi
    exit 0
  fi
  case "$arg" in
    UserKnownHostsFile=*) ukhf="${arg#UserKnownHostsFile=}" ;;
  esac
done
if [ -n "$ukhf" ]; then
  pub="$(cat "` + activePubFile + `")"
  printf '[10.2.10.88]:2222 %s\n' "$pub" > "$ukhf"
fi
exit 255
`
	if err := os.WriteFile(filepath.Join(bin, "ssh"), []byte(fakeSSH), 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))

	p, err := paths.Discover(home)
	if err != nil {
		t.Fatal(err)
	}
	reader := &Reader{Paths: p}
	editor := &Editor{
		Paths:  p,
		SafeFS: &safefs.Manager{BackupDir: p.BackupDir, IsSensitivePath: p.IsSensitivePath},
		Reader: reader,
	}

	// 1. UserKnownHostsFile /dev/null should be rejected cleanly.
	if _, err := reader.InspectHostKey("no-kh"); err == nil || !strings.Contains(err.Error(), "禁用了 known_hosts") {
		t.Fatalf("expected disabled known_hosts error, got %v", err)
	}

	// 2. Inspect fresh host (not yet in known_hosts).
	insp, err := reader.InspectHostKey("demo")
	if err != nil {
		t.Fatalf("InspectHostKey failed: %v", err)
	}
	if insp.Target != "[10.2.10.88]:2222" || insp.Fingerprint != fp1 || insp.KeyType != "ED25519" || insp.Bits != 256 {
		t.Fatalf("unexpected inspect result: %+v", insp)
	}
	if insp.HasExisting || insp.ExistingMatch {
		t.Fatalf("expected no existing known_hosts entry, got %+v", insp)
	}

	// 3. Trust with mismatched expected fingerprint must fail without writing.
	if _, err := editor.TrustKnownHost(TrustKnownHostRequest{
		Alias:               "demo",
		ExpectedFingerprint: "SHA256:wrong",
	}); err == nil || !strings.Contains(err.Error(), "指纹已变化") {
		t.Fatalf("expected TOCTOU mismatch error, got %v", err)
	}

	// 4. Trust with matching fingerprint appends cleanly.
	res, err := editor.TrustKnownHost(TrustKnownHostRequest{
		Alias:               "demo",
		ExpectedFingerprint: fp1,
	})
	if err != nil {
		t.Fatalf("TrustKnownHost failed: %v", err)
	}
	if res.Replaced || res.Fingerprint != fp1 || res.Target != "[10.2.10.88]:2222" {
		t.Fatalf("unexpected trust result: %+v", res)
	}
	if !reader.HasKnownHost("10.2.10.88", "2222") {
		t.Fatal("expected known_hosts entry after trust")
	}

	// 5. Re-inspect now reports existing_match=true; re-trusting is a no-op.
	insp2, err := reader.InspectHostKey("demo")
	if err != nil {
		t.Fatalf("second InspectHostKey failed: %v", err)
	}
	if !insp2.HasExisting || !insp2.ExistingMatch || insp2.ExistingFingerprint != fp1 {
		t.Fatalf("expected existing_match=true, got %+v", insp2)
	}

	// 6. Simulate remote host key rotation (pub2 / fp2).
	if err := os.WriteFile(activePubFile, []byte(pub2), 0o600); err != nil {
		t.Fatal(err)
	}
	inspConflict, err := reader.InspectHostKey("demo")
	if err != nil {
		t.Fatalf("InspectHostKey conflict failed: %v", err)
	}
	if !inspConflict.HasExisting || inspConflict.ExistingMatch || inspConflict.ExistingFingerprint != fp1 || inspConflict.Fingerprint != fp2 {
		t.Fatalf("expected conflict state, got %+v", inspConflict)
	}

	// 7. Trust without replace=true must refuse to overwrite conflict.
	if _, err := editor.TrustKnownHost(TrustKnownHostRequest{
		Alias:               "demo",
		ExpectedFingerprint: fp2,
		Replace:             false,
	}); err == nil || !strings.Contains(err.Error(), "确认替换") {
		t.Fatalf("expected replace required error, got %v", err)
	}

	// 8. Trust with replace=true removes old entry and writes new key.
	replacedRes, err := editor.TrustKnownHost(TrustKnownHostRequest{
		Alias:               "demo",
		ExpectedFingerprint: fp2,
		Replace:             true,
	})
	if err != nil {
		t.Fatalf("TrustKnownHost replace failed: %v", err)
	}
	if !replacedRes.Replaced || replacedRes.Fingerprint != fp2 {
		t.Fatalf("unexpected replaced result: %+v", replacedRes)
	}

	// 9. Verify only fp2 remains in known_hosts.
	inspFinal, err := reader.InspectHostKey("demo")
	if err != nil {
		t.Fatalf("final InspectHostKey failed: %v", err)
	}
	if !inspFinal.HasExisting || !inspFinal.ExistingMatch || inspFinal.ExistingFingerprint != fp2 {
		t.Fatalf("expected final match with fp2, got %+v", inspFinal)
	}
}

func TestProbeHostDetectsOSAndRouterOS(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = ln.Close() }()
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			_ = c.Close()
		}
	}()
	_, port, _ := net.SplitHostPort(ln.Addr().String())

	bin := t.TempDir()
	fakeSSH := `#!/bin/sh
last=""
for arg in "$@"; do
  last="$arg"
done
for arg in "$@"; do
  if [ "$arg" = -G ]; then
    printf 'hostname 127.0.0.1\nuser demo\nport %s\n' "` + port + `"
    exit 0
  fi
done
case "$last" in
  *"uname -s"*)
    # Previous argument is the alias.
    alias=""
    prev=""
    for arg in "$@"; do
      alias="$prev"
      prev="$arg"
    done
    if [ "$alias" = "shros" ]; then
      echo "bad command name sh (line 1 column 1)"
      exit 1
    fi
    printf 'Linux\nDebian GNU/Linux 12 (bookworm)\n'
    exit 0
    ;;
  "/system resource print")
    printf 'version: 7.25.3\nboard-name: RB450Gx4\narchitecture-name: arm\nplatform: MikroTik\n'
    exit 0
    ;;
esac
exit 0
`
	if err := os.WriteFile(filepath.Join(bin, "ssh"), []byte(fakeSSH), 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))

	home := t.TempDir()
	p, err := paths.Discover(home)
	if err != nil {
		t.Fatal(err)
	}
	r := &Reader{Paths: p}

	linuxRes, err := r.ProbeHost("linux-box")
	if err != nil {
		t.Fatalf("ProbeHost linux-box failed: %v", err)
	}
	if !linuxRes.SSHAuthOK || linuxRes.Unsupported || linuxRes.RemoteOS != "Debian GNU/Linux 12 (bookworm)" {
		t.Fatalf("unexpected linux probe: %+v", linuxRes)
	}

	rosRes, err := r.ProbeHost("shros")
	if err != nil {
		t.Fatalf("ProbeHost shros failed: %v", err)
	}
	if !rosRes.SSHAuthOK || !rosRes.Unsupported || rosRes.RemoteOS != "MikroTik RouterOS 7.25.3 (RB450Gx4)" {
		t.Fatalf("unexpected RouterOS probe: %+v", rosRes)
	}
}
