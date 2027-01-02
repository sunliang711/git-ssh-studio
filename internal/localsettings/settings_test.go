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

func TestSaveKeepsEveryFeature(t *testing.T) {
	p, err := paths.Discover(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s := Settings{WorkDir: "~/Dropbox/ops", HiddenHosts: []string{"web"}}
	s.GitTargets = map[string]GitTarget{"mini": {Alias: "macmini", Applied: "abc"}}
	if err := Update(p, func(saved *Settings) { *saved = s }); err != nil {
		t.Fatal(err)
	}
	got, err := Load(p)
	if err != nil || !reflect.DeepEqual(got, s) {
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
	update(func(s *Settings) { s.WorkDir = "~/ops" })
	for i := range machines {
		update(func(s *Settings) {
			if s.GitTargets == nil {
				s.GitTargets = make(map[string]GitTarget)
			}
			s.GitTargets[fmt.Sprint(i)] = GitTarget{Alias: "box"}
		})
	}
	update(func(s *Settings) { s.HiddenHosts = []string{"web"} })
	wg.Wait()
	got, err := Load(p)
	if err != nil || got.WorkDir != "~/ops" || len(got.HiddenHosts) != 1 || len(got.GitTargets) != machines {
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
