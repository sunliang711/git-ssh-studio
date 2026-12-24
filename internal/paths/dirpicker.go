package paths

import (
	"bytes"
	"context"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

// PickDirectoryResult describes the outcome of opening a native OS folder picker.
type PickDirectoryResult struct {
	Supported      bool   `json:"supported"`
	Canceled       bool   `json:"canceled,omitempty"`
	Path           string `json:"path,omitempty"`
	DisplayPath    string `json:"display_path,omitempty"`
	FallbackReason string `json:"fallback_reason,omitempty"`
}

const macChooseFolderScript = `on run argv
  set startDir to POSIX file (item 1 of argv)
  tell me to activate
  set chosen to choose folder with prompt (item 2 of argv) default location startDir
  return POSIX path of chosen
end run
`

// PickDirectory opens a native OS folder-selection dialog when supported on the host,
// returning Supported=false when unavailable so the UI can fall back to the built-in browser.
func (p *Paths) PickDirectory(ctx context.Context, rawInitialPath, prompt string) (*PickDirectoryResult, error) {
	startDir, err := p.resolveExistingStartDir(rawInitialPath)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(prompt) == "" {
		prompt = "选择 ros-setup 配置档案工作目录"
	}

	if p.PickDirFunc != nil {
		selected, canceled, supported, reason := p.PickDirFunc(ctx, startDir, prompt)
		return p.formatPickResult(selected, canceled, supported, reason), nil
	}

	switch runtime.GOOS {
	case "darwin":
		if _, lookErr := exec.LookPath("osascript"); lookErr != nil {
			return &PickDirectoryResult{Supported: false, FallbackReason: "系统未找到 osascript"}, nil
		}
		cmd := exec.CommandContext(ctx, "osascript", "-", startDir, prompt)
		cmd.Stdin = strings.NewReader(macChooseFolderScript)
		var stdout, stderr bytes.Buffer
		cmd.Stdout = &stdout
		cmd.Stderr = &stderr
		runErr := cmd.Run()
		if runErr != nil {
			errText := strings.TrimSpace(stderr.String())
			if strings.Contains(errText, "-128") || strings.Contains(strings.ToLower(errText), "user canceled") {
				return &PickDirectoryResult{Supported: true, Canceled: true}, nil
			}
			if ctx.Err() != nil {
				return &PickDirectoryResult{Supported: true, Canceled: true}, nil
			}
			reason := errText
			if reason == "" {
				reason = runErr.Error()
			}
			return &PickDirectoryResult{Supported: false, FallbackReason: reason}, nil
		}
		return p.formatPickResult(stdout.String(), false, true, ""), nil

	default:
		return &PickDirectoryResult{Supported: false, FallbackReason: "当前系统暂不支持原生弹窗，已切换为内置目录浏览"}, nil
	}
}

func (p *Paths) formatPickResult(selected string, canceled, supported bool, reason string) *PickDirectoryResult {
	if !supported {
		return &PickDirectoryResult{Supported: false, FallbackReason: reason}
	}
	if canceled {
		return &PickDirectoryResult{Supported: true, Canceled: true}
	}
	trimmed := strings.TrimSpace(selected)
	if trimmed == "" {
		return &PickDirectoryResult{Supported: true, Canceled: true}
	}
	clean := filepath.Clean(trimmed)
	return &PickDirectoryResult{
		Supported:   true,
		Path:        clean,
		DisplayPath: p.CollapseHome(clean),
	}
}
