package paths

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestDiscoverAndIncludes(t *testing.T) {
	home := t.TempDir()
	sshDir := filepath.Join(home, ".ssh")
	repoDir := filepath.Join(home, ".local", "apps", "init")
	sshCfgDir := filepath.Join(repoDir, "config", "ssh")
	if err := os.MkdirAll(sshDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(sshCfgDir, 0o755); err != nil {
		t.Fatal(err)
	}

	// Initialize a git repo in repoDir with shared.conf tracked and local.conf ignored.
	sharedPath := filepath.Join(sshCfgDir, "shared.conf")
	localRepoPath := filepath.Join(sshCfgDir, "local.conf")
	if err := os.WriteFile(sharedPath, []byte("Host demo\n  HostName 1.2.3.4\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(localRepoPath, []byte("Host localbox\n  HostName 10.0.0.2\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(repoDir, ".gitignore"), []byte("/config/ssh/local.conf\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	runGit(t, repoDir, "init")
	runGit(t, repoDir, "add", ".gitignore", "config/ssh/shared.conf")

	sshConfigContent := "# managed-by: init/sshconfig\n" +
		"Include " + localRepoPath + "\n" +
		"Include ~/.ssh/config.local\n" +
		"Include " + sharedPath + "\n"
	if err := os.WriteFile(filepath.Join(sshDir, "config"), []byte(sshConfigContent), 0o600); err != nil {
		t.Fatal(err)
	}

	p, err := Discover(home)
	if err != nil {
		t.Fatalf("Discover failed: %v", err)
	}
	if p.InitRepoRoot != repoDir {
		t.Fatalf("InitRepoRoot = %q, want %q", p.InitRepoRoot, repoDir)
	}
	if p.DefaultLocalSSHConfig != filepath.Join(sshDir, "config.local") {
		t.Fatalf("DefaultLocalSSHConfig = %q", p.DefaultLocalSSHConfig)
	}

	includes := p.ReadSSHIncludes()
	if len(includes) != 3 {
		t.Fatalf("len(includes) = %d, want 3", len(includes))
	}
	if includes[0].Layer != "local" || includes[0].Tracked {
		t.Fatalf("includes[0] = %+v, want local & untracked", includes[0])
	}
	if includes[1].Layer != "local" || includes[1].Exists {
		t.Fatalf("includes[1] = %+v, want local & non-existent", includes[1])
	}
	if includes[2].Layer != "shared" || !includes[2].Tracked {
		t.Fatalf("includes[2] = %+v, want shared & tracked", includes[2])
	}
}

func TestIsSensitivePath(t *testing.T) {
	p, err := Discover(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		path string
		want bool
	}{
		{p.GitCredentials, true},
		{filepath.Join(p.SSHDir, "id_ed25519"), true},
		{filepath.Join(p.SSHDir, "id_rsa"), true},
		{filepath.Join(p.SSHDir, "server.pem"), true},
		{filepath.Join(p.SSHDir, "id_ed25519.pub"), false},
		{filepath.Join(p.SSHDir, "config"), false},
		{filepath.Join(p.SSHDir, "config.local"), false},
		{p.GitAllowedSigners, false},
	}
	for _, tc := range cases {
		if got := p.IsSensitivePath(tc.path); got != tc.want {
			t.Errorf("IsSensitivePath(%q) = %v, want %v", tc.path, got, tc.want)
		}
	}
}

func TestResolveDefaultROSConfig(t *testing.T) {
	root := t.TempDir()
	exeDir := filepath.Join(root, "app")
	cwdDir := filepath.Join(root, "work")
	tmpDir := filepath.Join(root, "tmp")
	for _, dir := range []string{exeDir, cwdDir, tmpDir} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	exePath := filepath.Join(exeDir, "gsctl")

	// Neither exists -> defaults to same directory as executable.
	if got := resolveDefaultROSConfig(exePath, cwdDir, tmpDir); got != filepath.Join(exeDir, "config") {
		t.Fatalf("no file: got %q, want exeDir/config", got)
	}

	// Only cwd/config exists -> falls back to cwd/config.
	cwdCfg := filepath.Join(cwdDir, "config")
	if err := os.WriteFile(cwdCfg, []byte("subnet=10.1.1.0/24\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := resolveDefaultROSConfig(exePath, cwdDir, tmpDir); got != cwdCfg {
		t.Fatalf("cwd exists: got %q, want %q", got, cwdCfg)
	}

	// Both exist -> prefers executable's directory.
	exeCfg := filepath.Join(exeDir, "config")
	if err := os.WriteFile(exeCfg, []byte("subnet=10.1.2.0/24\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := resolveDefaultROSConfig(exePath, cwdDir, tmpDir); got != exeCfg {
		t.Fatalf("exe exists: got %q, want %q", got, exeCfg)
	}

	// Executable under go-build temp dir (go run) -> prefers cwd/config.
	tmpExe := filepath.Join(tmpDir, "go-build12345", "b001", "exe", "gsctl")
	if got := resolveDefaultROSConfig(tmpExe, cwdDir, tmpDir); got != cwdCfg {
		t.Fatalf("temp exe: got %q, want %q", got, cwdCfg)
	}
}

func runGit(t *testing.T, dir string, args ...string) {
	t.Helper()
	cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git %v failed: %v\n%s", args, err, string(out))
	}
}
