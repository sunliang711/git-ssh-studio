package localsettings

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"ops-studio/internal/paths"
)

func write(t *testing.T, file, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
}

func read(t *testing.T, file string) string {
	t.Helper()
	raw, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

// newStore returns a home whose state directory has both kinds of profiles.
func newStore(t *testing.T) *paths.Paths {
	t.Helper()
	p, err := paths.Discover(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	write(t, filepath.Join(p.StateDir, "git-profiles/common/config.gitconfig"), "git")
	write(t, filepath.Join(p.StateDir, "git-profiles/machines/mac/files/work"), "file")
	write(t, filepath.Join(p.StateDir, "ros-profiles.json"), "ros")
	write(t, filepath.Join(p.StateDir, "session-token"), "secret")
	return p
}

func entries(t *testing.T, dir string) string {
	t.Helper()
	list, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, e := range list {
		names = append(names, e.Name())
	}
	return strings.Join(names, " ")
}

func wantDir(t *testing.T, p *paths.Paths, want string, wantCustom bool) {
	t.Helper()
	if dir, custom, err := WorkDir(p); err != nil || p.CollapseHome(dir) != want || custom != wantCustom {
		t.Errorf("got %s %v %v, want %s %v", dir, custom, err, want, wantCustom)
	}
}

func TestSetWorkDirTakesBothKindsAlong(t *testing.T) {
	p := newStore(t)
	wantDir(t, p, "~/.local/state/opsctl", false)
	if err := SetWorkDir(p, " ~/sync/ops/ ", true); err != nil {
		t.Fatal(err)
	}
	wantDir(t, p, "~/sync/ops", true)
	dir := filepath.Join(p.HomeDir, "sync/ops")
	// The token and everything else of this computer stay behind.
	if got := entries(t, dir); got != "git-profiles ros-profiles.json" {
		t.Errorf("got %s", got)
	}
	if read(t, filepath.Join(dir, "git-profiles/machines/mac/files/work")) != "file" || read(t, filepath.Join(dir, "ros-profiles.json")) != "ros" {
		t.Error("the content differs")
	}
	// Choosing the same directory again is no conflict, also through a link.
	link := filepath.Join(p.HomeDir, "link")
	if err := os.Symlink(dir, link); err != nil {
		t.Fatal(err)
	}
	if err := SetWorkDir(p, link, true); err != nil {
		t.Error(err)
	}
	if err := SetWorkDir(p, "", false); err != nil {
		t.Fatal(err)
	}
	wantDir(t, p, "~/.local/state/opsctl", false)
}

func TestSetWorkDirNeverOverwrites(t *testing.T) {
	for _, name := range []string{"git-profiles/common/config.gitconfig", "ros-profiles.json"} {
		p := newStore(t)
		dir := filepath.Join(p.HomeDir, "sync")
		write(t, filepath.Join(dir, name), "theirs")
		err := SetWorkDir(p, dir, true)
		if err == nil || !strings.Contains(err.Error(), strings.Split(name, "/")[0]) {
			t.Errorf("%s: got %v", name, err)
		}
		if got := entries(t, dir); got != strings.Split(name, "/")[0] || read(t, filepath.Join(dir, name)) != "theirs" {
			t.Errorf("%s: the directory has changed: %s", name, got)
		}
		wantDir(t, p, "~/.local/state/opsctl", false)
		if err := SetWorkDir(p, dir, false); err != nil {
			t.Error(err)
		}
		wantDir(t, p, "~/sync", true)
	}
}

func TestSetWorkDirLeavesNothingHalfDone(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root can read everything")
	}
	p := newStore(t)
	if err := os.Chmod(filepath.Join(p.StateDir, "ros-profiles.json"), 0); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(p.HomeDir, "sync")
	if err := SetWorkDir(p, dir, true); err == nil {
		t.Error("expected an error")
	}
	if got := entries(t, dir); got != "" {
		t.Errorf("left behind: %s", got)
	}
	wantDir(t, p, "~/.local/state/opsctl", false)
}

func TestSetWorkDirRejects(t *testing.T) {
	p := newStore(t)
	write(t, filepath.Join(p.HomeDir, "file"), "")
	for _, raw := range []string{"relative/dir", "~/file", "/a\nb", "~/.local/state/opsctl/git-profiles/x"} {
		if err := SetWorkDir(p, raw, true); err == nil {
			t.Errorf("%q was accepted", raw)
		}
	}
	wantDir(t, p, "~/.local/state/opsctl", false)
	if err := Update(p, func(s *Settings) { s.WorkDir = "by/hand" }); err != nil {
		t.Fatal(err)
	}
	if _, _, err := WorkDir(p); err == nil {
		t.Error("a relative directory was accepted")
	}
}
