package gitprofile

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// fakeSSH puts an ssh first in PATH that writes its arguments to the returned file and then runs body.
func fakeSSH(t *testing.T, body string) (argsFile string) {
	t.Helper()
	bin := t.TempDir()
	argsFile = filepath.Join(bin, "args")
	script := "#!/bin/sh\nprintf '%s|' \"$@\" >> '" + argsFile + "'\necho >> '" + argsFile + "'\n" + body + "\n"
	if err := os.WriteFile(filepath.Join(bin, "ssh"), []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	return argsFile
}

// The other SSH tests replace the connection, so this one covers the ssh command itself.
func TestApplyRunsSSH(t *testing.T) {
	s := newService(t)
	sampleHome(t, s)
	importAll(t, s, "vps")
	must(s.SetTarget(SetTargetRequest{Machine: "vps", Alias: "box"}))(t)
	home := t.TempDir()
	argsFile := fakeSSH(t, "echo Welcome\nHOME='"+home+"' exec sh -s")

	preview := must(s.Apply(context.Background(), ApplyRequest{Machine: "vps", DryRun: true}))(t)
	must(s.Apply(context.Background(), ApplyRequest{Machine: "vps", PlanID: preview.PlanID}))(t)
	if _, err := os.Stat(filepath.Join(home, ".config/opsctl/git/profile.gitconfig")); err != nil {
		t.Errorf("the profile did not arrive: %v", err)
	}
	// The preview reads the computer once; applying reads it again and then writes.
	raw, err := os.ReadFile(argsFile)
	want := strings.Repeat("-T|-o|BatchMode=yes|-o|ConnectTimeout=10|box|sh -s|\n", 3)
	if err != nil || string(raw) != want {
		t.Errorf("ssh was called with:\n%s\nwant:\n%s", raw, want)
	}
}

func TestSSHFailures(t *testing.T) {
	s := newService(t)
	sampleHome(t, s)
	importAll(t, s, "vps")
	must(s.SetTarget(SetTargetRequest{Machine: "vps", Alias: "box"}))(t)
	for body, want := range map[string]string{
		"echo 'Permission denied (publickey).' >&2; exit 255": "连接 box 失败（需要能免密登录，且对方是 Linux 或 macOS）: Permission denied (publickey).",
		"exit 255":           "连接 box 失败（需要能免密登录，且对方是 Linux 或 macOS）: exit status 255",
		"echo 'not a shell'": "对方没有返回完整结果，可能不是 Linux 或 macOS 主机",
	} {
		fakeSSH(t, body)
		_, err := s.Apply(context.Background(), ApplyRequest{Machine: "vps", DryRun: true})
		if err == nil || err.Error() != want {
			t.Errorf("%s:\ngot  %v\nwant %s", body, err, want)
		}
	}
}
