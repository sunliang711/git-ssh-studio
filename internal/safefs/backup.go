package safefs

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"time"
)

// FileChange represents a proposed write to a single configuration file.
type FileChange struct {
	Path            string      `json:"path"`
	DisplayPath     string      `json:"display_path"`
	ExistsBefore    bool        `json:"exists_before"`
	OriginalContent string      `json:"-"`
	NewContent      string      `json:"-"`
	Diff            string      `json:"diff"`
	Mode            fs.FileMode `json:"-"`
	// Remove deletes the file instead of writing NewContent.
	Remove bool `json:"remove,omitempty"`
}

func (c FileChange) apply() error {
	if c.Remove {
		return os.Remove(c.Path)
	}
	return atomicWriteFile(c.Path, []byte(c.NewContent), c.Mode)
}

// BackupFileMeta captures the pre-change state of one file inside a backup snapshot.
type BackupFileMeta struct {
	Path         string      `json:"path"`
	DisplayPath  string      `json:"display_path"`
	Existed      bool        `json:"existed"`
	Mode         fs.FileMode `json:"mode"`
	SnapshotName string      `json:"snapshot_name,omitempty"`
}

// BackupRecord describes a single atomic transaction backup on disk.
type BackupRecord struct {
	ID        string           `json:"id"`
	Summary   string           `json:"summary"`
	CreatedAt time.Time        `json:"created_at"`
	Files     []BackupFileMeta `json:"files"`
}

// Manager performs safe atomic writes with automatic backup and rollback on verification failure.
type Manager struct {
	BackupDir       string
	IsSensitivePath func(string) bool
}

// BuildChange reads the current content of path and computes a FileChange with unified diff.
func (m *Manager) BuildChange(path, displayPath, newContent string, defaultMode fs.FileMode) (FileChange, error) {
	if m.IsSensitivePath != nil && m.IsSensitivePath(path) {
		return FileChange{}, fmt.Errorf("refusing to modify sensitive path: %s", path)
	}
	var orig string
	var exists bool
	mode := defaultMode
	info, err := os.Stat(path)
	if err == nil {
		exists = true
		mode = info.Mode().Perm()
		raw, readErr := os.ReadFile(path)
		if readErr != nil {
			return FileChange{}, readErr
		}
		orig = string(raw)
	} else if !errors.Is(err, os.ErrNotExist) {
		return FileChange{}, err
	}

	diff := UnifiedDiff("a/"+displayPath, "b/"+displayPath, orig, newContent)
	return FileChange{
		Path:            path,
		DisplayPath:     displayPath,
		ExistsBefore:    exists,
		OriginalContent: orig,
		NewContent:      newContent,
		Diff:            diff,
		Mode:            mode,
	}, nil
}

// ApplyChanges snapshots original files, writes changes atomically, and rolls back if verifyFn fails.
func (m *Manager) ApplyChanges(summary string, changes []FileChange, verifyFn func() error) (*BackupRecord, error) {
	var effective []FileChange
	for _, c := range changes {
		if m.IsSensitivePath != nil && m.IsSensitivePath(c.Path) {
			return nil, fmt.Errorf("refusing to modify sensitive path: %s", c.Path)
		}
		if c.ExistsBefore && !c.Remove && c.OriginalContent == c.NewContent {
			continue
		}
		effective = append(effective, c)
	}
	if len(effective) == 0 {
		return nil, nil
	}

	record, snapDir, err := m.createBackup(summary, effective)
	if err != nil {
		return nil, fmt.Errorf("create backup: %w", err)
	}

	for _, c := range effective {
		if err := c.apply(); err != nil {
			_ = restoreFromRecord(record, snapDir)
			return nil, fmt.Errorf("write %s: %w", c.Path, err)
		}
	}

	if verifyFn != nil {
		if err := verifyFn(); err != nil {
			rbErr := restoreFromRecord(record, snapDir)
			if rbErr != nil {
				return nil, fmt.Errorf("verification failed (%v) and rollback failed (%v)", err, rbErr)
			}
			return nil, fmt.Errorf("verification failed, rolled back automatically: %w", err)
		}
	}

	return record, nil
}

// ListBackups returns backup records ordered newest first.
func (m *Manager) ListBackups() ([]BackupRecord, error) {
	entries, err := os.ReadDir(m.BackupDir)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var records []BackupRecord
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(m.BackupDir, entry.Name(), "manifest.json"))
		if err != nil {
			continue
		}
		var rec BackupRecord
		if err := json.Unmarshal(raw, &rec); err != nil {
			continue
		}
		records = append(records, rec)
	}
	sort.Slice(records, func(i, j int) bool {
		return records[i].CreatedAt.After(records[j].CreatedAt)
	})
	return records, nil
}

// RestoreChanges returns the backup and the changes that put its files back to that state.
func (m *Manager) RestoreChanges(id string) (*BackupRecord, []FileChange, error) {
	if id != filepath.Base(id) || id == "." || id == ".." {
		return nil, nil, fmt.Errorf("invalid backup id: %q", id)
	}
	snapDir := filepath.Join(m.BackupDir, id)
	raw, err := os.ReadFile(filepath.Join(snapDir, "manifest.json"))
	if err != nil {
		return nil, nil, err
	}
	var rec BackupRecord
	if err := json.Unmarshal(raw, &rec); err != nil {
		return nil, nil, err
	}
	var changes []FileChange
	for _, f := range rec.Files {
		content := ""
		if f.Existed {
			snapshot, err := os.ReadFile(filepath.Join(snapDir, f.SnapshotName))
			if err != nil {
				return nil, nil, err
			}
			content = string(snapshot)
		}
		change, err := m.BuildChange(f.Path, f.DisplayPath, content, f.Mode)
		if err != nil {
			return nil, nil, err
		}
		if !f.Existed {
			if !change.ExistsBefore {
				continue
			}
			change.Remove = true
		}
		changes = append(changes, change)
	}
	return &rec, changes, nil
}

func (m *Manager) createBackup(summary string, changes []FileChange) (*BackupRecord, string, error) {
	if err := os.MkdirAll(m.BackupDir, 0o700); err != nil {
		return nil, "", err
	}
	now := time.Now()
	id := fmt.Sprintf("%s-%s", now.Format("20060102-150405"), randomHex(3))
	snapDir := filepath.Join(m.BackupDir, id)
	if err := os.MkdirAll(snapDir, 0o700); err != nil {
		return nil, "", err
	}

	rec := &BackupRecord{
		ID:        id,
		Summary:   summary,
		CreatedAt: now,
	}
	for idx, c := range changes {
		meta := BackupFileMeta{
			Path:        c.Path,
			DisplayPath: c.DisplayPath,
			Existed:     c.ExistsBefore,
			Mode:        c.Mode,
		}
		if c.ExistsBefore {
			snapName := fmt.Sprintf("file-%d.bak", idx)
			if err := os.WriteFile(filepath.Join(snapDir, snapName), []byte(c.OriginalContent), 0o600); err != nil {
				return nil, "", err
			}
			meta.SnapshotName = snapName
		}
		rec.Files = append(rec.Files, meta)
	}
	manifestBytes, err := json.MarshalIndent(rec, "", "  ")
	if err != nil {
		return nil, "", err
	}
	if err := os.WriteFile(filepath.Join(snapDir, "manifest.json"), manifestBytes, 0o600); err != nil {
		return nil, "", err
	}
	return rec, snapDir, nil
}

func restoreFromRecord(rec *BackupRecord, snapDir string) error {
	for _, f := range rec.Files {
		if !f.Existed {
			if err := os.Remove(f.Path); err != nil && !errors.Is(err, os.ErrNotExist) {
				return err
			}
			continue
		}
		raw, err := os.ReadFile(filepath.Join(snapDir, f.SnapshotName))
		if err != nil {
			return err
		}
		mode := f.Mode
		if mode == 0 {
			mode = 0o600
		}
		if err := atomicWriteFile(f.Path, raw, mode); err != nil {
			return err
		}
	}
	return nil
}

// WriteFileAtomic replaces path in one step so readers never see a half-written file.
func WriteFileAtomic(path string, data []byte, mode fs.FileMode) error {
	return atomicWriteFile(path, data, mode)
}

func atomicWriteFile(path string, data []byte, mode fs.FileMode) error {
	dir := filepath.Dir(path)
	dirMode := fs.FileMode(0o755)
	if filepath.Base(dir) == ".ssh" {
		dirMode = 0o700
	}
	if err := os.MkdirAll(dir, dirMode); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".opsctl-tmp-*")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	cleanup := func() { _ = os.Remove(tmpName) }

	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		cleanup()
		return err
	}
	if err := tmp.Chmod(mode); err != nil {
		_ = tmp.Close()
		cleanup()
		return err
	}
	if err := tmp.Close(); err != nil {
		cleanup()
		return err
	}
	if err := os.Rename(tmpName, path); err != nil {
		cleanup()
		return err
	}
	return nil
}

func randomHex(nBytes int) string {
	b := make([]byte, nBytes)
	if _, err := rand.Read(b); err != nil {
		return "000000"
	}
	return hex.EncodeToString(b)
}
