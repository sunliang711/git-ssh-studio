// Package paths discovers and normalizes local Git, SSH, and tunnel file locations.
package paths

import (
	"bufio"
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
)

// SSHIncludeEntry describes a single Include target declared in ~/.ssh/config.
type SSHIncludeEntry struct {
	RawPath  string `json:"raw_path"`
	Path     string `json:"path"`
	Exists   bool   `json:"exists"`
	Layer    string `json:"layer"` // "local" or "shared"
	Tracked  bool   `json:"tracked"`
	RepoRoot string `json:"repo_root,omitempty"`
	Label    string `json:"label"`
	Order    int    `json:"order"`
}

// Paths holds all resolved configuration and state paths for opsctl.
type Paths struct {
	HomeDir               string `json:"home_dir"`
	GitConfig             string `json:"git_config"`
	GitAllowedSigners     string `json:"git_allowed_signers"`
	GitCredentials        string `json:"git_credentials"`
	SSHDir                string `json:"ssh_dir"`
	SSHConfig             string `json:"ssh_config"`
	DefaultLocalSSHConfig string `json:"default_local_ssh_config"`
	InitLocalSSHConfig    string `json:"init_local_ssh_config,omitempty"`
	InitSharedSSHConfig   string `json:"init_shared_ssh_config,omitempty"`
	InitRepoRoot          string `json:"init_repo_root,omitempty"`
	TunnelDir             string `json:"tunnel_dir"`
	StateDir              string `json:"state_dir"`
	BackupDir             string `json:"backup_dir"`
	// GitProfileDir is where Git profiles are installed. It is at the same place below every home directory.
	GitProfileDir         string `json:"git_profile_dir"`
	OnePasswordSock       string `json:"one_password_sock"`
	OnePasswordSignBin    string `json:"one_password_sign_bin"`
	DefaultLocalSSHKeyPub string `json:"default_local_ssh_key_pub"`
	OrbStackSSHConfig     string `json:"orbstack_ssh_config"`
	LegacySSHLocal        string `json:"legacy_ssh_local"`
	ROSProfilesFile       string `json:"ros_profiles_file"`

	// PickDirFunc overrides the native OS directory picker in tests.
	PickDirFunc func(ctx context.Context, startDir, prompt string) (selected string, canceled bool, supported bool, reason string) `json:"-"`
}

// GitProfileDirEnv names the environment variable that moves GitProfileDir.
const GitProfileDirEnv = "OPSCTL_GIT_DIR"

const defaultGitProfileDir = "~/.config/opsctl/git"

// The folder name ends up unquoted in Git config and shell scripts on other computers.
var plainRelPath = regexp.MustCompile(`^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$`)

func (p *Paths) setGitProfileDir(raw string) error {
	if raw = strings.TrimSpace(raw); raw == "" {
		raw = defaultGitProfileDir
	}
	dir := filepath.Clean(p.ExpandHome(raw))
	rel, inside := strings.CutPrefix(dir, p.HomeDir+string(filepath.Separator))
	switch {
	case !inside:
		return fmt.Errorf("%s=%s 无效：必须是主目录里的文件夹，例如 %s", GitProfileDirEnv, raw, defaultGitProfileDir)
	case !plainRelPath.MatchString(filepath.ToSlash(rel)):
		return fmt.Errorf("%s=%s 无效：路径只能用字母、数字、点、横线和下划线", GitProfileDirEnv, raw)
	}
	if info, err := os.Stat(dir); err == nil && !info.IsDir() {
		return fmt.Errorf("%s=%s 无效：这是一个文件，不是文件夹", GitProfileDirEnv, raw)
	}
	p.GitProfileDir = dir
	return nil
}

// Discover resolves paths relative to the current user's home directory (or homeOverride in tests, which
// also ignores the environment).
func Discover(homeOverride string) (*Paths, error) {
	home, gitProfileDir := homeOverride, ""
	if home == "" {
		gitProfileDir = os.Getenv(GitProfileDirEnv)
		var err error
		home, err = os.UserHomeDir()
		if err != nil {
			return nil, err
		}
	}
	home = filepath.Clean(home)

	sshDir := filepath.Join(home, ".ssh")
	stateDir := filepath.Join(home, ".local", "state", "opsctl")
	p := &Paths{
		HomeDir:               home,
		GitConfig:             filepath.Join(home, ".gitconfig"),
		GitAllowedSigners:     filepath.Join(home, ".config", "git", "allowed_signers"),
		GitCredentials:        filepath.Join(home, ".git-credentials"),
		SSHDir:                sshDir,
		SSHConfig:             filepath.Join(sshDir, "config"),
		DefaultLocalSSHConfig: filepath.Join(sshDir, "config.local"),
		TunnelDir:             filepath.Join(sshDir, "tunnels"),
		StateDir:              stateDir,
		BackupDir:             filepath.Join(stateDir, "backups"),
		OnePasswordSock:       filepath.Join(home, "Library", "Group Containers", "2BUA8C4S2C.com.1password", "t", "agent.sock"),
		OnePasswordSignBin:    "/Applications/1Password.app/Contents/MacOS/op-ssh-sign",
		DefaultLocalSSHKeyPub: filepath.Join(sshDir, "id_ed25519.pub"),
		OrbStackSSHConfig:     filepath.Join(home, ".orbstack", "ssh", "config"),
		LegacySSHLocal:        filepath.Join(sshDir, "local"),
	}

	if err := p.setGitProfileDir(gitProfileDir); err != nil {
		return nil, err
	}

	// Discover init repo paths from ~/.ssh/config Include directives or fallback default.
	includes := p.ReadSSHIncludes()
	for _, inc := range includes {
		if strings.HasSuffix(inc.Path, filepath.Join("config", "ssh", "shared.conf")) {
			p.InitSharedSSHConfig = inc.Path
			p.InitRepoRoot = filepath.Clean(filepath.Join(filepath.Dir(inc.Path), "..", ".."))
		}
		if strings.HasSuffix(inc.Path, filepath.Join("config", "ssh", "local.conf")) {
			p.InitLocalSSHConfig = inc.Path
			if p.InitRepoRoot == "" {
				p.InitRepoRoot = filepath.Clean(filepath.Join(filepath.Dir(inc.Path), "..", ".."))
			}
		}
	}
	if p.InitRepoRoot == "" {
		fallbackRepo := filepath.Join(home, ".local", "apps", "init")
		if info, err := os.Stat(fallbackRepo); err == nil && info.IsDir() {
			p.InitRepoRoot = fallbackRepo
		}
	}
	if p.InitRepoRoot != "" {
		if p.InitSharedSSHConfig == "" {
			p.InitSharedSSHConfig = filepath.Join(p.InitRepoRoot, "config", "ssh", "shared.conf")
		}
		if p.InitLocalSSHConfig == "" {
			p.InitLocalSSHConfig = filepath.Join(p.InitRepoRoot, "config", "ssh", "local.conf")
		}
	}
	p.ROSProfilesFile = filepath.Join(stateDir, "ros-profiles.json")

	return p, nil
}

// ExpandHome expands a leading ~/ to HomeDir.
func (p *Paths) ExpandHome(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "~" {
		return p.HomeDir
	}
	if strings.HasPrefix(raw, "~/") {
		return filepath.Join(p.HomeDir, raw[2:])
	}
	return raw
}

// CollapseHome replaces a leading HomeDir prefix with ~/ for display.
func (p *Paths) CollapseHome(abs string) string {
	clean := filepath.Clean(abs)
	if clean == p.HomeDir {
		return "~"
	}
	prefix := p.HomeDir + string(filepath.Separator)
	if strings.HasPrefix(clean, prefix) {
		return "~/" + strings.TrimPrefix(clean, prefix)
	}
	return clean
}

// ReadSSHIncludes parses top-level Include directives from ~/.ssh/config and classifies their sync layer.
func (p *Paths) ReadSSHIncludes() []SSHIncludeEntry {
	f, err := os.Open(p.SSHConfig)
	if err != nil {
		return []SSHIncludeEntry{}
	}
	defer func() { _ = f.Close() }()

	entries := []SSHIncludeEntry{}
	scanner := bufio.NewScanner(f)
	order := 0
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 2 || !strings.EqualFold(fields[0], "Include") {
			continue
		}
		for _, raw := range fields[1:] {
			order++
			expanded := p.ExpandHome(raw)
			if !filepath.IsAbs(expanded) {
				expanded = filepath.Join(p.SSHDir, expanded)
			}
			expanded = filepath.Clean(expanded)
			_, statErr := os.Stat(expanded)
			exists := statErr == nil

			tracked, repoRoot := gitTrackStatus(expanded)
			layer := "local"
			label := "本机配置"
			if tracked {
				layer = "shared"
				label = "共享 · 随 init 同步"
			} else if strings.HasSuffix(expanded, filepath.Join("config", "ssh", "local.conf")) {
				label = "本机 · init 仓库内(已忽略)"
			} else if expanded == p.DefaultLocalSSHConfig {
				label = "本机 · 默认私有层"
			} else if expanded == p.OrbStackSSHConfig {
				label = "本机 · OrbStack"
			}

			entries = append(entries, SSHIncludeEntry{
				RawPath:  raw,
				Path:     expanded,
				Exists:   exists,
				Layer:    layer,
				Tracked:  tracked,
				RepoRoot: repoRoot,
				Label:    label,
				Order:    order,
			})
		}
	}
	return entries
}

// gitTrackStatus checks if targetPath resides in a Git repository and is tracked by Git.
func gitTrackStatus(targetPath string) (tracked bool, repoRoot string) {
	dir := filepath.Dir(targetPath)
	// Walk up to an existing directory so non-existent files inside an existing repo still resolve repoRoot.
	probeDir := dir
	for probeDir != "/" && probeDir != "." {
		if info, err := os.Stat(probeDir); err == nil && info.IsDir() {
			break
		}
		probeDir = filepath.Dir(probeDir)
	}
	out, err := exec.Command("git", "-C", probeDir, "rev-parse", "--show-toplevel").Output()
	if err != nil {
		return false, ""
	}
	repoRoot = strings.TrimSpace(string(out))
	if repoRoot == "" {
		return false, ""
	}
	resolvedRoot, err := filepath.EvalSymlinks(repoRoot)
	if err != nil {
		resolvedRoot = repoRoot
	}
	resolvedTarget, err := filepath.EvalSymlinks(targetPath)
	if err != nil {
		// Target file may not exist yet; resolve parent directory instead.
		if resolvedDir, dirErr := filepath.EvalSymlinks(dir); dirErr == nil {
			resolvedTarget = filepath.Join(resolvedDir, filepath.Base(targetPath))
		} else {
			resolvedTarget = targetPath
		}
	}
	rel, err := filepath.Rel(resolvedRoot, resolvedTarget)
	if err != nil || strings.HasPrefix(rel, "..") {
		return false, repoRoot
	}
	cmd := exec.Command("git", "-C", repoRoot, "ls-files", "--error-unmatch", rel)
	if err := cmd.Run(); err != nil {
		return false, repoRoot
	}
	return true, repoRoot
}

// IsSensitivePath returns true for files that contain private keys or credential plaintext.
func (p *Paths) IsSensitivePath(target string) bool {
	clean := filepath.Clean(p.ExpandHome(target))
	base := filepath.Base(clean)
	if clean == p.GitCredentials || base == ".git-credentials" {
		return true
	}
	if strings.HasSuffix(base, ".pub") || strings.HasSuffix(base, ".conf") || base == "config" || base == "config.local" || base == "local" || base == "known_hosts" || base == "allowed_signers" {
		return false
	}
	if strings.HasPrefix(base, "id_") || strings.HasSuffix(base, ".pem") || strings.HasSuffix(base, ".key") || strings.HasSuffix(base, "_key") {
		return true
	}
	return false
}
