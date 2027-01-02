// Package localsettings stores per-machine opsctl preferences that must never travel with synced folders.
package localsettings

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"ops-studio/internal/paths"
	"ops-studio/internal/safefs"
)

// Settings is the content of settings.json. Every feature shares this one struct, because saving
// rewrites the whole file and a partial struct would drop the other features' values.
type Settings struct {
	ROSWorkDir string `json:"ros_work_dir,omitempty"`
	GitWorkDir string `json:"git_work_dir,omitempty"`
	// GitTargets maps the machines of the Git profiles to the computers they stand for, as seen from here.
	GitTargets map[string]GitTarget `json:"git_targets,omitempty"`
	// ToolsDir holds the tools for remote computers. Empty means the one of the init repository.
	ToolsDir string `json:"tools_dir,omitempty"`
	// HiddenHosts are SSH hosts that are not shown as computers.
	HiddenHosts []string `json:"hidden_hosts,omitempty"`
}

// GitTarget is the computer behind a machine name. An empty Alias means this computer.
type GitTarget struct {
	Alias string `json:"alias"`
	// Applied fingerprints the profile last installed over SSH, to tell whether it is out of date.
	Applied string `json:"applied,omitempty"`
}

func filePath(p *paths.Paths) string {
	return filepath.Join(p.StateDir, "settings.json")
}

// Load reads the local settings; a missing file yields zero values.
func Load(p *paths.Paths) (Settings, error) {
	file := filePath(p)
	raw, err := os.ReadFile(file)
	if errors.Is(err, os.ErrNotExist) {
		return Settings{}, nil
	}
	if err != nil {
		return Settings{}, fmt.Errorf("读取本机设置 %s 失败: %w", file, err)
	}
	var s Settings
	if err := json.Unmarshal(raw, &s); err != nil {
		return Settings{}, fmt.Errorf("解析本机设置 %s 失败: %w", file, err)
	}
	return s, nil
}

// updating serialises changes. All features share one file, so they must share one lock too.
var updating sync.Mutex

// Update changes the local settings. It is the only way to write them: reading, editing and saving happen in
// one step, so that features saving at the same time cannot undo each other's changes.
func Update(p *paths.Paths, edit func(*Settings)) error {
	updating.Lock()
	defer updating.Unlock()
	s, err := Load(p)
	if err != nil {
		return err
	}
	edit(&s)
	return save(p, s)
}

// save writes the local settings with owner-only permissions.
func save(p *paths.Paths, s Settings) error {
	data, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return fmt.Errorf("序列化本机设置失败: %w", err)
	}
	if err := os.MkdirAll(p.StateDir, 0o700); err != nil {
		return fmt.Errorf("创建目录失败: %w", err)
	}
	if err := safefs.WriteFileAtomic(filePath(p), append(data, '\n'), 0o600); err != nil {
		return fmt.Errorf("保存本机设置失败: %w", err)
	}
	return nil
}

// ResolveWorkDir returns the active work directory for a configured value, or defaultDir when unset.
func ResolveWorkDir(p *paths.Paths, configured, defaultDir string) (dir string, isCustom bool, err error) {
	configured = strings.TrimSpace(configured)
	if configured == "" {
		return defaultDir, false, nil
	}
	expanded := filepath.Clean(p.ExpandHome(configured))
	if !filepath.IsAbs(expanded) {
		return "", false, fmt.Errorf("无效的工作目录配置 %q: 必须是绝对路径或以 ~/ 开头", configured)
	}
	return expanded, true, nil
}

// PrepareWorkDir validates a directory typed by the user and creates it when missing.
func PrepareWorkDir(p *paths.Paths, raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if strings.ContainsAny(raw, "\r\n\x00") {
		return "", errors.New("工作目录不能包含换行或空字符")
	}
	expanded := filepath.Clean(p.ExpandHome(raw))
	if !filepath.IsAbs(expanded) {
		return "", fmt.Errorf("工作目录必须是绝对路径或以 ~/ 开头: %q", raw)
	}
	if info, err := os.Stat(expanded); err == nil && !info.IsDir() {
		return "", fmt.Errorf("目标路径不是目录: %s", expanded)
	}
	if err := os.MkdirAll(expanded, 0o700); err != nil {
		return "", fmt.Errorf("创建工作目录 %s 失败: %w", expanded, err)
	}
	return expanded, nil
}
