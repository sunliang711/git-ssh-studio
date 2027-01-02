package paths

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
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

func TestGitProfileDir(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	if err := os.WriteFile(filepath.Join(home, "file"), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	for raw, want := range map[string]string{
		"":                         ".config/opsctl/git",
		"~/dotfiles/git/":          "dotfiles/git",
		filepath.Join(home, "a.b"): "a.b",
		"~/x/../y":                 "y",
		"~":                        "",
		"~/":                       "",
		"~/../other":               "",
		"/etc/opsctl":              "",
		home + "-other/git":        "",
		"relative/git":             "",
		"~/with space":             "",
		"~/$(id)":                  "",
		"~/\"quoted\"":             "",
		"~/中文":                     "",
		"~/file":                   "",
	} {
		t.Setenv(GitProfileDirEnv, raw)
		p, err := Discover("")
		switch {
		case want == "":
			if err == nil || !strings.Contains(err.Error(), GitProfileDirEnv) {
				t.Errorf("%q must be refused with a reason, got %v", raw, err)
			}
		case err != nil:
			t.Errorf("%q: %v", raw, err)
		case p.GitProfileDir != filepath.Join(home, want):
			t.Errorf("%q = %q, want %q", raw, p.GitProfileDir, want)
		}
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

func runGit(t *testing.T, dir string, args ...string) {
	t.Helper()
	cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git %v failed: %v\n%s", args, err, string(out))
	}
}
