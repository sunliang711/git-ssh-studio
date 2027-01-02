package gitprofile

import (
	"fmt"
	"io/fs"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"git-ssh-studio/internal/golden"
)

// signingHome adds a shared signing setup and an identity per repository owner to sampleHome.
func signingHome(t *testing.T, s *Service) {
	t.Helper()
	sampleHome(t, s)
	const key = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAABAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhscHR4f"
	write(t, s.Paths.GitConfig, strings.Replace(read(t, s.Paths.GitConfig), "[includeIf ", `[gpg]
	format = ssh
[gpg "ssh"]
	allowedSignersFile = ~/.config/git/allowed_signers
[commit]
	gpgsign = true
[includeIf "hasconfig:remote.*.url:git@github.com:demo/**"]
	path = ~/.gitconfig-github
[includeIf `, 1))
	write(t, filepath.Join(s.Paths.HomeDir, ".gitconfig-github"), "[user]\n\temail = me@github.test\n\tsigningkey = "+key+"\n")
	write(t, s.Paths.GitAllowedSigners, "me@github.test "+key+"\n")
}

var (
	backupIDs  = regexp.MustCompile(`\d{8}-\d{6}-[0-9a-f]{6}`)
	timestamps = regexp.MustCompile(`"created_at": "[^"]*"`)
)

// dumpTree lists every file under dir with its permissions and content. What differs on each run, such
// as times and the temporary folder, is replaced.
func dumpTree(t *testing.T, dir string) string {
	t.Helper()
	var sb strings.Builder
	err := filepath.WalkDir(dir, func(file string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(dir, file)
		if err != nil {
			return err
		}
		fmt.Fprintf(&sb, "==> %s (%o)\n%s", filepath.ToSlash(rel), info.Mode().Perm(), withFinalNewline(read(t, file)))
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	out := strings.ReplaceAll(sb.String(), dir, "$HOME")
	out = backupIDs.ReplaceAllString(out, "<backup>")
	return timestamps.ReplaceAllString(out, `"created_at": "<time>"`)
}

// TestGeneratedFiles pins what other computers depend on: the synced profile folder, the exported
// package, and everything that applying a profile leaves on a target.
func TestGeneratedFiles(t *testing.T) {
	s := newService(t)
	signingHome(t, s)
	importAll(t, s, "mac")
	golden.Check(t, "store.txt", dumpTree(t, must(s.storeDir())(t)))
	golden.Check(t, "export.txt", dumpTree(t, unpackExport(t, s, "mac")))

	home := newTarget(t)
	write(t, filepath.Join(home, ".gitconfig"), "[user]\n\temail = root@server.test\n[color]\n\tui = never\n")
	remoteTo(s, "sh", home)
	applyTo(t, s, "mac", "box", "user.email")
	golden.Check(t, "applied.txt", dumpTree(t, home))
}
