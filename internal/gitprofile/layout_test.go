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

// After OPSCTL_GIT_DIR changed, the old include would come later in ~/.gitconfig and win over the new one.
func TestChangingInstallDirReplacesOldInclude(t *testing.T) {
	s := imported(t)
	check := func(t *testing.T, home string, install func(t *testing.T) string) {
		t.Helper()
		main := filepath.Join(home, ".gitconfig")
		const oldFile = ".config/opsctl/git/profile.gitconfig"
		write(t, filepath.Join(home, oldFile), profileMarker+" mac\n[user]\n\tname = Old\n")
		write(t, filepath.Join(home, "a+b/profile.gitconfig"), profileMarker+" mac\n[user]\n\tname = Older\n")
		write(t, filepath.Join(home, "extra"), "[color]\n\tui = never\n")
		write(t, main, "# mine\n[core]\n\tpager = cat\n[include]\n\tpath = ~/"+oldFile+"\n\tpath = ~/extra\n[alias]\n\tst = status\n"+
			"[include]\n\tpath = "+home+"/a+b/profile.gitconfig\n\tpath = ~/"+oldFile+"\n")

		out := install(t)
		want := "# mine\n[core]\n\tpager = cat\n[include]\n\tpath = ~/extra\n[alias]\n\tst = status\n[include]\n\tpath = ~/new/git/profile.gitconfig\n"
		if got := read(t, main); got != want {
			t.Errorf("unexpected ~/.gitconfig:\n%s\n%s", got, out)
		}
		if got := effective(t, home, home, "user.name"); got != "Demo" {
			t.Errorf("user.name = %q", got)
		}
		if !strings.Contains(out, "/.config/opsctl/git") || !strings.Contains(out, "/a+b") || !strings.Contains(out, "里的旧档案") {
			t.Errorf("the old folders must be named:\n%s", out)
		}
		if strings.Contains(out, "会盖") {
			t.Errorf("an old profile is no competing setting:\n%s", out)
		}
		if !exists(filepath.Join(home, oldFile)) {
			t.Error("the old folder must stay")
		}
		if out = install(t); strings.Contains(out, "里的旧档案") || read(t, main) != want {
			t.Errorf("a second run must change nothing:\n%s", out)
		}
	}
	moveInstallDir(s, "new/git")

	t.Run("apply", func(t *testing.T) {
		home := newTarget(t)
		remoteTo(s, "sh", home)
		check(t, home, func(t *testing.T) string {
			res := applyTo(t, s, "mac", "box")
			return strings.Join(append(res.Warnings, res.Note), "\n")
		})
	})
	forEachShell(t, func(t *testing.T, shell string) {
		home := newTarget(t)
		dir := unpackExport(t, s, "mac")
		check(t, home, func(t *testing.T) string {
			out, err := runInstall(t, shell, dir, home)
			if err != nil {
				t.Fatalf("%v\n%s", err, out)
			}
			return out
		})
	})
}

// Git uses the last include, so that is the profile to report.
func TestInstalledProfileIsTheLastIncluded(t *testing.T) {
	s := imported(t)
	home := s.Paths.HomeDir
	write(t, filepath.Join(home, s.layout().config()), profileMarker+" new\n")
	write(t, filepath.Join(home, "old/profile.gitconfig"), profileMarker+" old\n")
	include := func(paths ...string) installed {
		t.Helper()
		write(t, s.Paths.GitConfig, "[include]\n\tpath = "+strings.Join(paths, "\n\tpath = ")+"\n")
		p, ok := s.installedProfile()
		if !ok {
			t.Fatal("no profile found")
		}
		return p
	}
	current := "~/" + s.layout().config()
	if p := include(current, "~/old/profile.gitconfig"); p.machine != "old" || !p.linked || !p.moved {
		t.Errorf("got %+v", p)
	}
	if p := include("~/old/profile.gitconfig", current, "~/gone"); p.machine != "new" || !p.linked || p.moved {
		t.Errorf("got %+v", p)
	}
	if p := include("~/gone"); p.machine != "new" || p.linked {
		t.Errorf("got %+v", p)
	}
}

func TestStatusAfterChangingInstallDir(t *testing.T) {
	s := imported(t)
	must(s.CreateMachine(CreateMachineRequest{Name: "plain"}))(t)
	remoteTo(s, "sh", newTarget(t))
	applyTo(t, s, "plain", "box")
	applyTo(t, s, "mac", "")
	status := func() (local, remote string) {
		for _, m := range must(s.State())(t).Machines {
			if m.Machine == "mac" {
				local = m.Target.Status
			} else {
				remote = m.Target.Status
			}
		}
		return local, remote
	}
	if local, remote := status(); local != targetCurrent || remote != targetCurrent {
		t.Fatalf("after applying: %s, %s", local, remote)
	}

	moveInstallDir(s, "new/git")
	if local, remote := status(); local != targetOutdated || remote != targetOutdated {
		t.Errorf("after the change: %s, %s", local, remote)
	}
	if st := must(s.State())(t).Local; !st.Installed || !st.Linked || st.Machine != "mac" {
		t.Errorf("the old profile is still in effect: %+v", st)
	}
	for _, it := range must(s.PreviewImport("mac"))(t).Items {
		if it.ID == "push.default" && len(it.Values) != 1 {
			t.Errorf("settings of the old profile must not be imported: %+v", it)
		}
	}

	applyTo(t, s, "mac", "")
	applyTo(t, s, "plain", "box")
	if local, remote := status(); local != targetCurrent || remote != targetCurrent {
		t.Errorf("after applying again: %s, %s", local, remote)
	}
}
