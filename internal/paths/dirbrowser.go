package paths

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// DirEntry describes one subdirectory returned by BrowseDirectories.
type DirEntry struct {
	Name            string `json:"name"`
	Path            string `json:"path"`
	DisplayPath     string `json:"display_path"`
	HasProfilesFile bool   `json:"has_profiles_file,omitempty"`
}

// DirShortcut describes a common starting directory shortcut.
type DirShortcut struct {
	Label       string `json:"label"`
	Path        string `json:"path"`
	DisplayPath string `json:"display_path"`
}

// DirBrowseResult lists subdirectories (and optionally files) and quick shortcuts for the picker.
type DirBrowseResult struct {
	CurrentDir      string        `json:"current_dir"`
	DisplayDir      string        `json:"display_dir"`
	ParentDir       string        `json:"parent_dir,omitempty"`
	HasProfilesFile bool          `json:"has_profiles_file"`
	Shortcuts       []DirShortcut `json:"shortcuts"`
	Entries         []DirEntry    `json:"entries"`
	Files           []DirEntry    `json:"files,omitempty"`
}

func hasProfiles(dir string) bool {
	if info, err := os.Stat(filepath.Join(dir, "ros-profiles.json")); err == nil && !info.IsDir() {
		return true
	}
	info, err := os.Stat(filepath.Join(dir, "git-profiles"))
	return err == nil && info.IsDir()
}

func isExistingDir(dir string) bool {
	info, err := os.Stat(dir)
	return err == nil && info.IsDir()
}

func (p *Paths) resolveExistingStartDir(rawPath string) (string, error) {
	raw := strings.TrimSpace(rawPath)
	if strings.ContainsAny(raw, "\r\n\x00") {
		return "", fmt.Errorf("目录路径包含非法字符")
	}

	target := p.HomeDir
	if raw != "" {
		expanded := p.ExpandHome(raw)
		if !filepath.IsAbs(expanded) {
			return "", fmt.Errorf("目录路径必须是绝对路径或以 ~/ 开头: %q", raw)
		}
		target = filepath.Clean(expanded)
	}

	// Walk up until an existing directory is found (useful if user typed a new subfolder).
	for target != "/" && !isExistingDir(target) {
		parent := filepath.Dir(target)
		if parent == target {
			break
		}
		target = parent
	}
	if !isExistingDir(target) {
		target = p.HomeDir
	}
	return target, nil
}

// BrowseDirectories lists subdirectories under rawPath (falling back to the nearest
// existing ancestor or HomeDir when rawPath does not exist yet).
func (p *Paths) BrowseDirectories(rawPath string, showHidden bool) (*DirBrowseResult, error) {
	return p.BrowseEntries(rawPath, showHidden, false)
}

// BrowseEntries lists subdirectories (and regular non-sensitive files when includeFiles is true).
func (p *Paths) BrowseEntries(rawPath string, showHidden, includeFiles bool) (*DirBrowseResult, error) {
	target, err := p.resolveExistingStartDir(rawPath)
	if err != nil {
		return nil, err
	}

	dirEntries, err := os.ReadDir(target)
	if err != nil {
		return nil, fmt.Errorf("读取目录 %s 失败: %w", target, err)
	}

	entries := make([]DirEntry, 0, len(dirEntries))
	var files []DirEntry
	for _, de := range dirEntries {
		name := de.Name()
		if !showHidden && strings.HasPrefix(name, ".") {
			continue
		}
		fullPath := filepath.Join(target, name)
		isDir := de.IsDir()
		if !isDir && de.Type()&os.ModeSymlink != 0 {
			isDir = isExistingDir(fullPath)
		}
		if isDir {
			entries = append(entries, DirEntry{
				Name:            name,
				Path:            fullPath,
				DisplayPath:     p.CollapseHome(fullPath),
				HasProfilesFile: hasProfiles(fullPath),
			})
			continue
		}
		if !includeFiles || name == ".DS_Store" || p.IsSensitivePath(fullPath) {
			continue
		}
		if info, statErr := os.Stat(fullPath); statErr == nil && info.Mode().IsRegular() {
			files = append(files, DirEntry{
				Name:        name,
				Path:        fullPath,
				DisplayPath: p.CollapseHome(fullPath),
			})
		}
	}
	sort.Slice(entries, func(i, j int) bool {
		return strings.ToLower(entries[i].Name) < strings.ToLower(entries[j].Name)
	})
	sort.Slice(files, func(i, j int) bool {
		return strings.ToLower(files[i].Name) < strings.ToLower(files[j].Name)
	})

	parentDir := ""
	if target != "/" {
		if parent := filepath.Dir(target); parent != target {
			parentDir = parent
		}
	}

	return &DirBrowseResult{
		CurrentDir:      target,
		DisplayDir:      p.CollapseHome(target),
		ParentDir:       parentDir,
		HasProfilesFile: hasProfiles(target),
		Shortcuts:       p.commonDirShortcuts(),
		Entries:         entries,
		Files:           files,
	}, nil
}

// CreateSubdirectory creates one immediate child folder inside parentDir.
func (p *Paths) CreateSubdirectory(rawParent, name string) (*DirEntry, error) {
	parentRaw := strings.TrimSpace(rawParent)
	if parentRaw == "" {
		parentRaw = p.HomeDir
	}
	parent := filepath.Clean(p.ExpandHome(parentRaw))
	if !filepath.IsAbs(parent) || !isExistingDir(parent) {
		return nil, fmt.Errorf("父目录不存在或无效: %q", rawParent)
	}

	cleanName := strings.TrimSpace(name)
	if cleanName == "" || cleanName == "." || cleanName == ".." || strings.ContainsAny(cleanName, "/\\\r\n\x00") {
		return nil, fmt.Errorf("无效的文件夹名称: %q", name)
	}

	fullPath := filepath.Join(parent, cleanName)
	if err := os.Mkdir(fullPath, 0o700); err != nil {
		return nil, fmt.Errorf("创建文件夹失败: %w", err)
	}
	return &DirEntry{
		Name:            cleanName,
		Path:            fullPath,
		DisplayPath:     p.CollapseHome(fullPath),
		HasProfilesFile: hasProfiles(fullPath),
	}, nil
}

func (p *Paths) commonDirShortcuts() []DirShortcut {
	candidates := []struct {
		label string
		dir   string
	}{
		{"主目录 (~)", p.HomeDir},
		{"默认档案目录", p.StateDir},
		{"Dropbox", filepath.Join(p.HomeDir, "Dropbox")},
		{"CloudStorage", filepath.Join(p.HomeDir, "Library", "CloudStorage")},
		{"Sync", filepath.Join(p.HomeDir, "Sync")},
		{"桌面", filepath.Join(p.HomeDir, "Desktop")},
		{"文稿", filepath.Join(p.HomeDir, "Documents")},
	}

	// Also surface Dropbox* folders inside ~/Library/CloudStorage on modern macOS.
	if matches, err := filepath.Glob(filepath.Join(p.HomeDir, "Library", "CloudStorage", "Dropbox*")); err == nil {
		for _, m := range matches {
			candidates = append(candidates, struct {
				label string
				dir   string
			}{filepath.Base(m), m})
		}
	}

	seen := make(map[string]bool)
	var out []DirShortcut
	for _, c := range candidates {
		clean := filepath.Clean(c.dir)
		if seen[clean] || !isExistingDir(clean) {
			continue
		}
		seen[clean] = true
		out = append(out, DirShortcut{
			Label:       c.label,
			Path:        clean,
			DisplayPath: p.CollapseHome(clean),
		})
	}
	return out
}
