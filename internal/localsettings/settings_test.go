package localsettings

import (
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"sync"
	"testing"

	"ops-studio/internal/paths"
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
	if err := Update(p, func(saved *Settings) { *saved = s }); err != nil {
		t.Fatal(err)
	}
	got, err := Load(p)
	if err != nil || !reflect.DeepEqual(got, s) || got.ROSWorkDir != "~/Dropbox/ros" {
		t.Fatalf("settings lost on save: %+v %v", got, err)
	}
}

func TestUpdatesAtTheSameTimeKeepEachOther(t *testing.T) {
	p, err := paths.Discover(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	const machines = 40
	var wg sync.WaitGroup
	update := func(edit func(*Settings)) {
		wg.Go(func() {
			if err := Update(p, edit); err != nil {
				t.Error(err)
			}
		})
	}
	update(func(s *Settings) { s.ROSWorkDir = "~/ros" })
	for i := range machines {
		update(func(s *Settings) {
			if s.GitTargets == nil {
				s.GitTargets = make(map[string]GitTarget)
			}
			s.GitTargets[fmt.Sprint(i)] = GitTarget{Alias: "box"}
		})
	}
	update(func(s *Settings) { s.GitWorkDir = "~/git" })
	wg.Wait()
	got, err := Load(p)
	if err != nil || got.ROSWorkDir != "~/ros" || got.GitWorkDir != "~/git" || len(got.GitTargets) != machines {
		t.Fatalf("changes lost: %+v %v", got, err)
	}
}

func TestBrokenSettingsAreNotOverwritten(t *testing.T) {
	p, err := paths.Discover(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(p.StateDir, 0o700); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(p.StateDir, "settings.json")
	if err := os.WriteFile(file, []byte("{broken"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := Update(p, func(*Settings) { t.Error("there is nothing to edit") }); err == nil {
		t.Error("expected an error")
	}
	if raw, _ := os.ReadFile(file); string(raw) != "{broken" {
		t.Errorf("the file was replaced: %q", raw)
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
