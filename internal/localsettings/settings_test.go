package localsettings

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"git-ssh-studio/internal/paths"
)

func TestSaveKeepsEveryFeatureAndReadsOldFiles(t *testing.T) {
	p, err := paths.Discover(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(p.StateDir, 0o700); err != nil {
		t.Fatal(err)
	}
	// Files written before the Git work directory existed only carry ros_work_dir.
	if err := os.WriteFile(filepath.Join(p.StateDir, "settings.json"), []byte(`{"ros_work_dir":"~/Dropbox/ros"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	s, err := Load(p)
	if err != nil || s.ROSWorkDir != "~/Dropbox/ros" {
		t.Fatalf("old settings not readable: %+v %v", s, err)
	}
	s.GitWorkDir = "~/Dropbox/git"
	s.GitTargets = map[string]GitTarget{"mini": {Alias: "macmini", Applied: "abc"}}
	if err := Save(p, s); err != nil {
		t.Fatal(err)
	}
	got, err := Load(p)
	if err != nil || !reflect.DeepEqual(got, s) || got.ROSWorkDir != "~/Dropbox/ros" {
		t.Fatalf("settings lost on save: %+v %v", got, err)
	}
}

func TestResolveWorkDirRejectsRelative(t *testing.T) {
	p, _ := paths.Discover(t.TempDir())
	if _, _, err := ResolveWorkDir(p, "relative/dir", "/x"); err == nil {
		t.Fatal("relative work dir must be rejected")
	}
	if dir, custom, err := ResolveWorkDir(p, "", "/x"); err != nil || custom || dir != "/x" {
		t.Fatalf("unexpected default: %q %v %v", dir, custom, err)
	}
}
