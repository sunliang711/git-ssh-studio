package gitprofile

import (
	"archive/zip"
	"bytes"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// unpackExport exports a machine like the download button does and returns the unpacked folder.
func unpackExport(t *testing.T, s *Service, machine string) string {
	t.Helper()
	exp := must(s.Export(machine))(t)
	zr := must(zip.NewReader(bytes.NewReader(exp.Zip), int64(len(exp.Zip))))(t)
	dir := filepath.Join(t.TempDir(), "with space")
	for _, f := range zr.File {
		rc := must(f.Open())(t)
		raw := must(io.ReadAll(rc))(t)
		rc.Close()
		file := filepath.Join(dir, f.Name)
		write(t, file, string(raw))
		if err := os.Chmod(file, f.Mode().Perm()); err != nil {
			t.Fatal(err)
		}
	}
	return filepath.Join(dir, "opsctl-git-"+machine)
}

func runInstall(t *testing.T, shell, dir, home string, args ...string) (string, error) {
	t.Helper()
	cmd := exec.Command(shell, append([]string{filepath.Join(dir, "install.sh")}, args...)...)
	cmd.Env = gitEnv(home)
	out, err := cmd.CombinedOutput()
	return string(out), err
}

func forEachShell(t *testing.T, run func(t *testing.T, shell string)) {
	for _, shell := range []string{"sh", "dash", "bash", "zsh"} {
		if _, err := exec.LookPath(shell); err != nil {
			continue
		}
		t.Run(shell, func(t *testing.T) { run(t, shell) })
	}
}

func newTarget(t *testing.T) string {
	t.Helper()
	return must(filepath.EvalSymlinks(t.TempDir()))(t)
}

func TestInstallScriptOnCleanComputer(t *testing.T) {
	forEachShell(t, func(t *testing.T, shell string) {
		s := newService(t)
		sampleHome(t, s)
		importAll(t, s, "mac")
		dir, home := unpackExport(t, s, "mac"), newTarget(t)
		if info := must(os.Stat(filepath.Join(dir, "install.sh")))(t); info.Mode().Perm()&0o100 == 0 {
			t.Error("install.sh must be executable")
		}

		if out, err := runInstall(t, shell, dir, home, "--dry-run"); err != nil {
			t.Fatalf("%v\n%s", err, out)
		}
		if left := must(os.ReadDir(home))(t); len(left) != 0 {
			t.Fatalf("--dry-run must not write: %v", left)
		}

		out, err := runInstall(t, shell, dir, home)
		if err != nil {
			t.Fatalf("%v\n%s", err, out)
		}
		repo := initRepo(t, filepath.Join(home, "work", "repo"))
		if got := effective(t, home, repo, "user.email"); got != "me@work.test" {
			t.Errorf("work identity = %q\n%s", got, out)
		}
		if got := effective(t, home, home, "user.email"); got != "me@home.test" {
			t.Errorf("default identity = %q\n%s", got, out)
		}

		// opsctl itself finds nothing left to do afterwards.
		remoteTo(s, shell, home)
		must(s.SetTarget(SetTargetRequest{Machine: "mac", Alias: "box"}))(t)
		if res := must(s.Apply(t.Context(), ApplyRequest{Machine: "mac", DryRun: true}))(t); res.HasDiff {
			t.Errorf("the script and opsctl disagree: %+v", res.Changes)
		}
		if out, err = runInstall(t, shell, dir, home); err != nil || !strings.Contains(out, "已经是最新的") {
			t.Errorf("a second run must change nothing: %v\n%s", err, out)
		}
		if strings.Contains(out, "盖住") {
			t.Errorf("nothing hides the profile here:\n%s", out)
		}
	})
}

func TestInstallScriptKeepsOrReplacesExistingSettings(t *testing.T) {
	forEachShell(t, func(t *testing.T, shell string) {
		s := newService(t)
		sampleHome(t, s)
		importAll(t, s, "mac")
		dir, home := unpackExport(t, s, "mac"), newTarget(t)
		// ~/.gitconfig is a link into a dotfiles folder, and includes one more file.
		real, main := filepath.Join(home, "dotfiles", "gitconfig"), filepath.Join(home, ".gitconfig")
		original := "# mine\n[user]\n\temail = root@server.test\n[color]\n\tui = never\n[include]\n\tpath = ~/extra\n"
		write(t, real, original)
		write(t, filepath.Join(home, "extra"), "[pull]\n\trebase = false\n")
		write(t, filepath.Join(home, s.layout().files(), "old.txt"), "stale\n")
		write(t, filepath.Join(home, s.layout().config()), profileMarker+" mac\n")
		if err := os.Chmod(real, 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(real, main); err != nil {
			t.Fatal(err)
		}

		out, err := runInstall(t, shell, dir, home)
		if err != nil {
			t.Fatalf("%v\n%s", err, out)
		}
		for _, want := range []string{"user.email = root@server.test（会盖住", "pull.rebase 在 ~/.gitconfig 引入的 " + home + "/extra"} {
			if !strings.Contains(out, want) {
				t.Errorf("missing %q in:\n%s", want, out)
			}
		}
		if got := effective(t, home, home, "user.email"); got != "root@server.test" {
			t.Errorf("existing value must win, got %q", got)
		}
		if _, err := os.Stat(filepath.Join(home, s.layout().files(), "old.txt")); !os.IsNotExist(err) {
			t.Error("files the profile no longer uses must go")
		}
		backups := must(filepath.Glob(filepath.Join(home, ".config/opsctl/git-backups/*")))(t)
		if len(backups) != 1 || read(t, filepath.Join(backups[0], "gitconfig")) != original ||
			read(t, filepath.Join(backups[0], "git/files/old.txt")) != "stale\n" {
			t.Errorf("backup incomplete: %v", backups)
		}

		if out, err = runInstall(t, shell, dir, home, "--replace"); err != nil {
			t.Fatalf("%v\n%s", err, out)
		}
		repo := initRepo(t, filepath.Join(home, "work", "repo"))
		if got := effective(t, home, repo, "user.email"); got != "me@work.test" {
			t.Errorf("work identity = %q\n%s", got, out)
		}
		text := read(t, real)
		if !strings.Contains(text, "# mine") || !strings.Contains(text, "ui = never") || strings.Count(text, "profile.gitconfig") != 1 {
			t.Errorf("unexpected ~/.gitconfig:\n%s", text)
		}
		if info := must(os.Lstat(main))(t); info.Mode()&os.ModeSymlink == 0 {
			t.Error("~/.gitconfig must stay a link")
		}
		if info := must(os.Stat(real))(t); info.Mode().Perm() != 0o644 {
			t.Errorf("permissions changed to %v", info.Mode().Perm())
		}
	})
}

func TestInstallScriptRestoresOnFailure(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root can write everywhere")
	}
	forEachShell(t, func(t *testing.T, shell string) {
		s := newService(t)
		sampleHome(t, s)
		importAll(t, s, "mac")
		dir, home := unpackExport(t, s, "mac"), newTarget(t)
		main, managed := filepath.Join(home, ".gitconfig"), filepath.Join(home, s.layout().config())
		original := "[user]\n\tname = Keep\n"
		write(t, managed, "[a]\n\tb = old\n")
		// The last file to write is a link into a folder that cannot be written.
		locked := filepath.Join(home, "locked")
		write(t, filepath.Join(locked, "gitconfig"), original)
		if err := os.Symlink(filepath.Join(locked, "gitconfig"), main); err != nil {
			t.Fatal(err)
		}
		if err := os.Chmod(locked, 0o500); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { os.Chmod(locked, 0o700) })

		out, err := runInstall(t, shell, dir, home)
		if err == nil || !strings.Contains(out, "已恢复原样") {
			t.Fatalf("expected a restored failure: %v\n%s", err, out)
		}
		if got := read(t, main); got != original {
			t.Errorf("~/.gitconfig = %q", got)
		}
		if got := read(t, managed); got != "[a]\n\tb = old\n" {
			t.Errorf("profile = %q", got)
		}
		if left := must(filepath.Glob(filepath.Join(home, s.layout().files(), "*")))(t); len(left) != 0 {
			t.Errorf("new files must be removed again: %v", left)
		}
	})
}
