package tunnel

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"git-ssh-studio/internal/paths"
)

func TestTunnelMetadataCompatibilityAndDryRun(t *testing.T) {
	home := t.TempDir()
	tunnelDir := filepath.Join(home, ".ssh", "tunnels")
	if err := os.MkdirAll(tunnelDir, 0o700); err != nil {
		t.Fatal(err)
	}

	// Simulate an existing metadata file created by bash bin/sshTunnel.
	envContent := `metadata_version=2
name=nomad
mode=local
ssh_dest=frp200
ssh_port=
listen=127.0.0.1:4646
target=10.2.1.10:4646
log_file=` + filepath.Join(tunnelDir, "nomad.log") + `
identity_file=
jump_host=
strict_host_key_checking=
server_alive_interval=30
server_alive_count_max=3
verbose=0
started_at=2026-12-11T10:00:00+0800
`
	if err := os.WriteFile(filepath.Join(tunnelDir, "nomad.env"), []byte(envContent), 0o600); err != nil {
		t.Fatal(err)
	}

	p, err := paths.Discover(home)
	if err != nil {
		t.Fatal(err)
	}
	mgr := &Manager{Paths: p}

	list, err := mgr.List()
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 1 || list[0].Name != "nomad" || list[0].Status != "stale" {
		t.Fatalf("unexpected tunnel list: %+v", list)
	}

	// Test DryRun preview for a new tunnel.
	preview, err := mgr.Start(StartRequest{
		Name:    "vault-ui",
		Mode:    "local",
		SSHHost: "macmini",
		Listen:  "8200",
		Target:  "127.0.0.1:8200",
		DryRun:  true,
	})
	if err != nil {
		t.Fatalf("DryRun Start failed: %v", err)
	}
	if preview.Listen != "127.0.0.1:8200" || !strings.Contains(preview.CommandPreview, "-L 127.0.0.1:8200:127.0.0.1:8200") {
		t.Fatalf("unexpected dry run preview: %+v", preview)
	}

	// Clean stale tunnels.
	removed, err := mgr.Clean()
	if err != nil || removed != 1 {
		t.Fatalf("expected 1 cleaned stale tunnel, got %d, err=%v", removed, err)
	}
}
