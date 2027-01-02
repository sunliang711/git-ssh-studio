package gitprofile

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// moveInstallDir does what starting opsctl with another OPSCTL_GIT_DIR does.
func moveInstallDir(s *Service, rel string) {
	s.Paths.GitProfileDir = filepath.Join(s.Paths.HomeDir, rel)
}

func exists(file string) bool {
	_, err := os.Lstat(file)
	return err == nil
}

// Both ways to install must respect the folder, and agree with each other.
func TestCustomInstallDir(t *testing.T) {
	s := imported(t)
	moveInstallDir(s, "dotfiles/git")
	checkInstalled := func(t *testing.T, home string) {
		t.Helper()
		repo := initRepo(t, filepath.Join(home, "work", "repo"))
		if got := effective(t, home, repo, "user.email"); got != "me@work.test" {
			t.Errorf("work identity = %q", got)
		}
		if got := effective(t, home, repo, "core.excludesfile"); got != "~/dotfiles/git/files/gitignore_global" {
			t.Errorf("excludesfile = %q", got)
		}
		if text := read(t, filepath.Join(home, ".gitconfig")); !strings.HasPrefix(text, "[include]\n\tpath = ~/dotfiles/git/profile.gitconfig\n") {
			t.Errorf("unexpected ~/.gitconfig:\n%s", text)
		}
		if exists(filepath.Join(home, ".config")) {
			t.Error("nothing may go to the default folder")
		}
		// The folder was there before, so files in it may belong to someone else.
		if !exists(filepath.Join(home, "dotfiles/git/files/notes.txt")) {
			t.Error("a file that opsctl did not install must stay")
		}
	}
	target := func(t *testing.T) string {
		home := newTarget(t)
		write(t, filepath.Join(home, "dotfiles/git/files/notes.txt"), "mine\n")
		return home
	}

	t.Run("apply", func(t *testing.T) {
		home := target(t)
		remoteTo(s, "sh", home)
		applyTo(t, s, "mac", "box")
		checkInstalled(t, home)
	})
	forEachShell(t, func(t *testing.T, shell string) {
		home := target(t)
		dir := unpackExport(t, s, "mac")
		if out, err := runInstall(t, shell, dir, home); err != nil {
			t.Fatalf("%v\n%s", err, out)
		}
		checkInstalled(t, home)
		if text := read(t, filepath.Join(dir, "README.txt")); !strings.Contains(text, "cp profile.gitconfig ~/dotfiles/git/\n") {
			t.Errorf("the instructions name another folder:\n%s", text)
		}
	})
}
