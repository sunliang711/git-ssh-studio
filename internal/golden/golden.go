// Package golden compares test output with files under testdata, for output that must not change by
// accident. After an intended change, rewrite the files with `go test <package> -update` and review
// them in the diff.
package golden

import (
	"flag"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"git-ssh-studio/internal/safefs"
)

var update = flag.Bool("update", false, "rewrite the files under testdata")

// Check fails the test when got differs from the file testdata/<name>.
func Check(t *testing.T, name, got string) {
	t.Helper()
	file := filepath.Join("testdata", filepath.FromSlash(name))
	if *update {
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(got), 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	raw, err := os.ReadFile(file)
	if err != nil {
		t.Fatalf("%v (create it with -update)", err)
	}
	if want := string(raw); got != want {
		t.Errorf("output differs from %s; if this is intended, run the test with -update\n%s",
			file, strings.TrimSpace(safefs.UnifiedDiff("want", "got", want, got)))
	}
}
