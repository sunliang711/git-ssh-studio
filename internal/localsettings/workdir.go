package localsettings

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"ops-studio/internal/paths"
	"ops-studio/internal/safefs"
)

// What the work directory holds.
const (
	GitProfilesDir  = "git-profiles"
	ROSProfilesFile = "ros-profiles.json"
)

// WorkDir returns the directory that holds the profiles, and whether the user chose it.
func WorkDir(p *paths.Paths) (dir string, isCustom bool, err error) {
	s, err := Load(p)
	if err != nil {
		return "", false, err
	}
	configured := strings.TrimSpace(s.WorkDir)
	if configured == "" {
		return p.StateDir, false, nil
	}
	dir = filepath.Clean(p.ExpandHome(configured))
	if !filepath.IsAbs(dir) {
		return "", false, fmt.Errorf("无效的工作目录 %q: 必须是绝对路径或以 ~/ 开头", configured)
	}
	return dir, true, nil
}

// SetWorkDir switches the work directory, where an empty value restores the default. With copyExisting, the
// profiles of the present directory are copied along, and the switch is refused if the new one has its own.
func SetWorkDir(p *paths.Paths, raw string, copyExisting bool) error {
	raw = strings.TrimSpace(raw)
	dir := p.StateDir
	if raw != "" {
		var err error
		if dir, err = prepareWorkDir(p, raw); err != nil {
			return err
		}
	}
	if copyExisting {
		old, _, err := WorkDir(p)
		if err != nil {
			return err
		}
		if err := copyProfiles(old, dir); err != nil {
			return err
		}
	}
	return Update(p, func(s *Settings) { s.WorkDir = raw })
}

// prepareWorkDir validates a directory typed by the user and creates it when missing.
func prepareWorkDir(p *paths.Paths, raw string) (string, error) {
	if strings.ContainsAny(raw, "\r\n\x00") {
		return "", errors.New("工作目录不能包含换行或空字符")
	}
	dir := filepath.Clean(p.ExpandHome(raw))
	if !filepath.IsAbs(dir) {
		return "", fmt.Errorf("工作目录必须是绝对路径或以 ~/ 开头: %q", raw)
	}
	if info, err := os.Stat(dir); err == nil && !info.IsDir() {
		return "", fmt.Errorf("目标路径不是目录: %s", dir)
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", fmt.Errorf("创建工作目录 %s 失败: %w", dir, err)
	}
	return dir, nil
}

// copyProfiles copies everything aside first, so that a failure on the way leaves no half of it in the new directory.
func copyProfiles(from, to string) error {
	target, err := filepath.EvalSymlinks(to)
	if err != nil {
		return err
	}
	if real, err := filepath.EvalSymlinks(from); errors.Is(err, fs.ErrNotExist) || err == nil && real == target {
		return nil
	} else if err != nil {
		return err
	}
	var names []string
	for _, name := range []string{GitProfilesDir, ROSProfilesFile} {
		src, err := filepath.EvalSymlinks(filepath.Join(from, name))
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil {
			return err
		}
		if rel, err := filepath.Rel(src, target); err == nil && filepath.IsLocal(rel) {
			return fmt.Errorf("工作目录不能放在 %s 里面", name)
		}
		if _, err := os.Lstat(filepath.Join(to, name)); err == nil {
			return fmt.Errorf("目标目录里已经有 %s，没有复制，也没有切换；要直接使用那里的档案，请取消勾选复制", name)
		} else if !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		names = append(names, name)
	}
	if len(names) == 0 {
		return nil
	}
	staged, err := os.MkdirTemp(to, ".opsctl-copy-*")
	if err != nil {
		return err
	}
	defer func() { _ = os.RemoveAll(staged) }()
	for _, name := range names {
		if err := copyTree(filepath.Join(from, name), filepath.Join(staged, name)); err != nil {
			return fmt.Errorf("复制 %s 失败: %w", name, err)
		}
	}
	for _, name := range names {
		if err := os.Rename(filepath.Join(staged, name), filepath.Join(to, name)); err != nil {
			return fmt.Errorf("复制 %s 失败: %w", name, err)
		}
	}
	return nil
}

// copyTree copies a file, or the regular files of a directory.
func copyTree(src, dst string) error {
	src, err := filepath.EvalSymlinks(src)
	if err != nil {
		return err
	}
	return filepath.WalkDir(src, func(file string, d fs.DirEntry, err error) error {
		if err != nil || !d.Type().IsRegular() {
			return err
		}
		rel, err := filepath.Rel(src, file)
		if err != nil {
			return err
		}
		data, err := os.ReadFile(file)
		if err != nil {
			return err
		}
		return safefs.WriteFileAtomic(filepath.Join(dst, rel), data, 0o600)
	})
}
