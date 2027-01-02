package remote

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// fakeSSH puts an ssh first in PATH. The body sees the remote command as its last argument, $cmd.
func fakeSSH(t *testing.T, body string) {
	t.Helper()
	bin := t.TempDir()
	script := "#!/bin/sh\nfor cmd in \"$@\"; do :; done\n" + body + "\n"
	if err := os.WriteFile(filepath.Join(bin, "ssh"), []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
}

func TestDialOptions(t *testing.T) {
	short, err := os.MkdirTemp("/tmp", "ops")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = os.RemoveAll(short) }()
	// Both names lead to the same address and user.
	fakeSSH(t, `printf 'hostname 10.0.0.1\nuser me\nidentityfile %s\n' "$cmd$KEY"`)
	ctx := context.Background()
	dir := filepath.Join(short, "s")
	c := Dial(ctx, "box", dir)
	for _, want := range []string{"BatchMode=yes", "ConnectTimeout=10", "StrictHostKeyChecking=yes", "ClearAllForwardings=yes",
		"RemoteCommand=none", "ControlMaster=auto"} {
		if !slices.Contains(c.args, want) {
			t.Errorf("%s is missing: %q", want, c.args)
		}
	}
	if info, err := os.Stat(dir); err != nil || info.Mode().Perm() != 0o700 {
		t.Errorf("socket folder: %v %v", info, err)
	}
	socket := func(c *Conn) string {
		i := slices.IndexFunc(c.args, func(a string) bool { return strings.HasPrefix(a, "ControlPath=") })
		return strings.TrimPrefix(c.args[i], "ControlPath=")
	}
	first := socket(c)
	if filepath.Dir(first) != dir || socket(Dial(ctx, "box", dir)) != first {
		t.Errorf("the same host must share its connection: %s", first)
	}
	if socket(Dial(ctx, "other", dir)) == first {
		t.Error("another name must not share it")
	}
	t.Setenv("KEY", "2")
	if socket(Dial(ctx, "box", dir)) == first {
		t.Error("a changed config must not share it")
	}
	if got := socket(Dial(ctx, "box", filepath.Join(short, strings.Repeat("x", 80)))); got != "none" {
		t.Errorf("a path that is too long must switch sharing off: %s", got)
	}
	fakeSSH(t, "exit 255")
	if got := socket(Dial(ctx, "box", dir)); got != "none" {
		t.Errorf("without a readable config there is nothing to share: %s", got)
	}
}

func TestUpload(t *testing.T) {
	c := &Conn{alias: "box"}
	files := []File{{"a.sh", "echo hi\n"}, {"tool/it's b", "\x00\n"}}
	t.Run("files", func(t *testing.T) {
		fakeSSH(t, `echo "Welcome"; exec sh -c "$cmd"`)
		dir, err := c.Upload(context.Background(), files)
		if err != nil {
			t.Fatal(err)
		}
		if info, err := os.Stat(dir); err != nil || info.Mode().Perm() != 0o700 {
			t.Errorf("folder: %v %v", info, err)
		}
		for _, f := range files {
			if raw, err := os.ReadFile(filepath.Join(dir, f.Name)); err != nil || string(raw) != f.Content {
				t.Errorf("%s: %q %v", f.Name, raw, err)
			}
		}
		c.Remove(context.Background(), dir)
		if _, err := os.Stat(dir); !os.IsNotExist(err) {
			t.Errorf("the folder is still there: %v", err)
		}
	})
	for name, tc := range map[string]struct {
		body string
		want Failure
	}{
		"unknown key": {`echo "Host key verification failed." >&2; exit 255`, HostKeyUnknown},
		"changed key": {`printf '@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @\nHost key verification failed.\n' >&2; exit 255`, HostKeyChanged},
		"no login":    {`echo "me@box: Permission denied (publickey)." >&2; exit 255`, AuthFailed},
		"offline":     {`echo "ssh: connect to host box port 22: Connection refused" >&2; exit 255`, Unreachable},
		"router":      {`cat >/dev/null; echo "bad command name sh (line 1 column 1)"`, Unsupported},
		"git server":  {`cat >/dev/null; echo "Hi me! GitHub does not provide shell access." >&2; exit 1`, Unsupported},
	} {
		t.Run(name, func(t *testing.T) {
			fakeSSH(t, tc.body)
			_, err := c.Upload(context.Background(), files)
			var failure *Error
			if !errors.As(err, &failure) || failure.Kind != tc.want {
				t.Errorf("got %v, want %s", err, tc.want)
			}
		})
	}
	t.Run("no space", func(t *testing.T) {
		fakeSSH(t, `cat >/dev/null; echo "mktemp: No space left on device" >&2; exit 1`)
		if _, err := c.Upload(context.Background(), files); err == nil || !strings.Contains(err.Error(), "No space left") {
			t.Errorf("got %v", err)
		}
	})
	t.Run("early exit without reading stdin", func(t *testing.T) {
		fakeSSH(t, `echo code; exit 0`)
		localFile := filepath.Join(t.TempDir(), "blob.bin")
		if err := os.WriteFile(localFile, []byte("payload"), 0o600); err != nil {
			t.Fatal(err)
		}
		_, err := c.UploadWithPaths(context.Background(), files, map[string]string{"files/blob.bin": localFile})
		var failure *Error
		if !errors.As(err, &failure) || failure.Kind != Unsupported {
			t.Errorf("got %v, want Unsupported", err)
		}
	})
}
