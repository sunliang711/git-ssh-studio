package safefs

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestUnifiedDiff(t *testing.T) {
	oldTxt := "line1\nline2\nline3\n"
	newTxt := "line1\nline2-edited\nline3\nline4\n"
	d := UnifiedDiff("a/demo", "b/demo", oldTxt, newTxt)
	if !strings.Contains(d, "-line2") || !strings.Contains(d, "+line2-edited") || !strings.Contains(d, "+line4") {
		t.Fatalf("unexpected diff:\n%s", d)
	}
	if empty := UnifiedDiff("a/demo", "b/demo", oldTxt, oldTxt); empty != "" {
		t.Fatalf("expected empty diff, got %q", empty)
	}
}

func TestApplyAndRollbackOnVerifyFailure(t *testing.T) {
	dir := t.TempDir()
	mgr := &Manager{
		BackupDir: filepath.Join(dir, "backups"),
	}
	existing := filepath.Join(dir, "existing.conf")
	created := filepath.Join(dir, "new.conf")
	if err := os.WriteFile(existing, []byte("old-value\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	c1, err := mgr.BuildChange(existing, "~/existing.conf", "new-value\n", 0o600)
	if err != nil {
		t.Fatal(err)
	}
	c2, err := mgr.BuildChange(created, "~/new.conf", "fresh\n", 0o600)
	if err != nil {
		t.Fatal(err)
	}

	_, err = mgr.ApplyChanges("test failure", []FileChange{c1, c2}, func() error {
		return errors.New("syntax error")
	})
	if err == nil {
		t.Fatal("expected error from verifyFn")
	}

	got, err := os.ReadFile(existing)
	if err != nil || string(got) != "old-value\n" {
		t.Fatalf("existing file not rolled back: %q, err=%v", string(got), err)
	}
	if _, err := os.Stat(created); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("newly created file should be removed on rollback, err=%v", err)
	}
}

func TestApplyListAndRestoreBackup(t *testing.T) {
	dir := t.TempDir()
	mgr := &Manager{
		BackupDir: filepath.Join(dir, "backups"),
	}
	target := filepath.Join(dir, "config")
	if err := os.WriteFile(target, []byte("v1\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	c, err := mgr.BuildChange(target, "~/config", "v2\n", 0o600)
	if err != nil {
		t.Fatal(err)
	}
	rec, err := mgr.ApplyChanges("update to v2", []FileChange{c}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if got, _ := os.ReadFile(target); string(got) != "v2\n" {
		t.Fatalf("expected v2, got %q", string(got))
	}

	backups, err := mgr.ListBackups()
	if err != nil || len(backups) != 1 || backups[0].ID != rec.ID {
		t.Fatalf("unexpected backups: %+v, err=%v", backups, err)
	}

	restore := func(id string) string {
		t.Helper()
		_, changes, err := mgr.RestoreChanges(id)
		if err != nil {
			t.Fatal(err)
		}
		undo, err := mgr.ApplyChanges("restore", changes, nil)
		if err != nil || undo == nil {
			t.Fatalf("restore should create its own backup, got %+v, err=%v", undo, err)
		}
		return undo.ID
	}
	undoID := restore(rec.ID)
	if got, _ := os.ReadFile(target); string(got) != "v1\n" {
		t.Fatalf("expected v1 after restore, got %q", string(got))
	}
	restore(undoID)
	if got, _ := os.ReadFile(target); string(got) != "v2\n" {
		t.Fatalf("a restore should be undoable, got %q", string(got))
	}

	created := filepath.Join(dir, "created")
	c, err = mgr.BuildChange(created, "~/created", "", 0o600)
	if err != nil {
		t.Fatal(err)
	}
	rec, err = mgr.ApplyChanges("create file", []FileChange{c}, nil)
	if err != nil {
		t.Fatal(err)
	}
	undoID = restore(rec.ID)
	if _, err := os.Stat(created); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("restore should remove a file that did not exist before, err=%v", err)
	}
	restore(undoID)
	if _, err := os.Stat(created); err != nil {
		t.Fatalf("removed file should come back: %v", err)
	}
}
