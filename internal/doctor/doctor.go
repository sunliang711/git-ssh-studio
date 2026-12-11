// Package doctor aggregates diagnostic health checks across Git, SSH, 1Password, and tunnels.
package doctor

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"git-ssh-studio/internal/gitcfg"
	"git-ssh-studio/internal/paths"
	"git-ssh-studio/internal/sshcfg"
	"git-ssh-studio/internal/tunnel"
)

// CheckItem represents a single diagnostic check in the doctor report.
type CheckItem struct {
	ID         string `json:"id"`
	Category   string `json:"category"` // "git", "ssh", "tunnel"
	Status     string `json:"status"`   // "ok", "warn", "error"
	Title      string `json:"title"`
	Detail     string `json:"detail"`
	Suggestion string `json:"suggestion,omitempty"`
}

// Report summarizes all health checks and key paths.
type Report struct {
	Counts struct {
		OK    int `json:"ok"`
		Warn  int `json:"warn"`
		Error int `json:"error"`
	} `json:"counts"`
	Checks []CheckItem `json:"checks"`
}

// Runner executes non-destructive diagnostic checks.
type Runner struct {
	Paths  *paths.Paths
	Git    *gitcfg.Reader
	SSH    *sshcfg.Reader
	Tunnel *tunnel.Manager
}

// Run collects all Git, SSH, and Tunnel health checks.
func (r *Runner) Run() (*Report, error) {
	rep := &Report{}
	add := func(item CheckItem) {
		switch item.Status {
		case "ok":
			rep.Counts.OK++
		case "warn":
			rep.Counts.Warn++
		case "error":
			rep.Counts.Error++
		}
		rep.Checks = append(rep.Checks, item)
	}

	r.checkGit(add)
	r.checkSSH(add)
	r.checkTunnels(add)

	return rep, nil
}

func (r *Runner) checkGit(add func(CheckItem)) {
	ov, err := r.Git.Overview()
	if err != nil {
		add(CheckItem{
			ID:       "git-overview",
			Category: "git",
			Status:   "error",
			Title:    "读取 Git 配置失败",
			Detail:   err.Error(),
		})
		return
	}

	if ov.GlobalUser.Name == "" || ov.GlobalUser.Email == "" {
		add(CheckItem{
			ID:         "git-identity",
			Category:   "git",
			Status:     "error",
			Title:      "Git 全局身份未配置完整",
			Detail:     "~/.gitconfig 中缺少 user.name 或 user.email",
			Suggestion: "在 Git 页面补全默认全局身份",
		})
	} else {
		add(CheckItem{
			ID:       "git-identity",
			Category: "git",
			Status:   "ok",
			Title:    "Git 全局默认身份正常",
			Detail:   fmt.Sprintf("%s <%s>", ov.GlobalUser.Name, ov.GlobalUser.Email),
		})
	}

	// Check signing readiness.
	switch ov.Signing.Mode {
	case "1password":
		if ov.Signing.OnePasswordBinReady && ov.Signing.OnePasswordSockReady {
			add(CheckItem{
				ID:       "git-signing",
				Category: "git",
				Status:   "ok",
				Title:    "Git 签名：1Password 模式就绪",
				Detail:   "op-ssh-sign 与 1Password SSH Agent Socket 均在线",
			})
		} else {
			add(CheckItem{
				ID:         "git-signing",
				Category:   "git",
				Status:     "warn",
				Title:      "1Password 签名组件未全部就绪",
				Detail:     fmt.Sprintf("op-ssh-sign=%v, agent.sock=%v", ov.Signing.OnePasswordBinReady, ov.Signing.OnePasswordSockReady),
				Suggestion: "确认 1Password 已打开并启用 SSH Agent，或切回本地密钥签名模式",
			})
		}
	case "local":
		if ov.Signing.LocalKeyReady {
			add(CheckItem{
				ID:       "git-signing",
				Category: "git",
				Status:   "ok",
				Title:    "Git 签名：本地 SSH 密钥模式就绪",
				Detail:   "使用 " + ov.Signing.SigningKey,
			})
		} else {
			add(CheckItem{
				ID:         "git-signing",
				Category:   "git",
				Status:     "error",
				Title:      "本地签名密钥文件不存在",
				Detail:     "配置指向 " + ov.Signing.SigningKey,
				Suggestion: "检查私钥路径或切换为 1Password 模式",
			})
		}
	default:
		add(CheckItem{
			ID:       "git-signing",
			Category: "git",
			Status:   "warn",
			Title:    "Git 提交签名未启用或非 SSH 模式",
			Detail:   fmt.Sprintf("commit.gpgsign=%v, gpg.format=%s", ov.Signing.CommitGpgSign, ov.Signing.GpgFormat),
		})
	}

	// Detect Git wildmatch trap: `hasconfig:remote.*.url:git@host:**` without a slash.
	var brokenRules []string
	for _, rule := range ov.IncludeIfRules {
		if strings.HasPrefix(rule.Condition, "hasconfig:remote.*.url:git@") &&
			strings.HasSuffix(rule.Condition, ":**") {
			brokenRules = append(brokenRules, rule.Condition)
		}
	}
	if len(brokenRules) > 0 {
		add(CheckItem{
			ID:         "git-includeif-wildmatch",
			Category:   "git",
			Status:     "warn",
			Title:      fmt.Sprintf("发现 %d 条 Git includeIf 匹配规则可能不生效", len(brokenRules)),
			Detail:     strings.Join(brokenRules, "；") + " — 在 Git wildmatch 规则中，冒号后的 `**` 没有前置 `/` 时不会跨斜杠匹配 `org/repo.git`",
			Suggestion: "在 Git 页面将该条件改为 `git@域名:**/**`（或 `git@域名:*/*`），并用模拟器验证",
		})
	} else {
		add(CheckItem{
			ID:       "git-includeif-wildmatch",
			Category: "git",
			Status:   "ok",
			Title:    fmt.Sprintf("Git includeIf 规则检查通过（共 %d 条）", len(ov.IncludeIfRules)),
			Detail:   "所有条件分身规则语法正常",
		})
	}

	// Check credential.helper duplicates.
	if len(ov.CredentialHelpers) > 1 {
		parts := make([]string, 0, len(ov.CredentialHelpers))
		for _, h := range ov.CredentialHelpers {
			parts = append(parts, fmt.Sprintf("%s (%s)", h.Helper, h.Scope))
		}
		add(CheckItem{
			ID:         "git-credential-helpers",
			Category:   "git",
			Status:     "warn",
			Title:      fmt.Sprintf("检测到 %d 个 credential.helper 叠加", len(ov.CredentialHelpers)),
			Detail:     strings.Join(parts, " → "),
			Suggestion: "可在 Git 页面整理全局 credential.helper，只保留需要的一个",
		})
	}
}

func (r *Runner) checkSSH(add func(CheckItem)) {
	ov, err := r.SSH.Overview()
	if err != nil {
		add(CheckItem{
			ID:       "ssh-overview",
			Category: "ssh",
			Status:   "error",
			Title:    "读取 SSH 配置失败",
			Detail:   err.Error(),
		})
		return
	}

	if _, err := os.Stat(r.Paths.SSHConfig); err != nil {
		add(CheckItem{
			ID:         "ssh-wrapper",
			Category:   "ssh",
			Status:     "error",
			Title:      "缺少 ~/.ssh/config 入口文件",
			Detail:     err.Error(),
			Suggestion: "运行 init 的 zsh-setup.sh install 生成三层 Include 入口",
		})
	} else {
		add(CheckItem{
			ID:       "ssh-wrapper",
			Category: "ssh",
			Status:   "ok",
			Title:    fmt.Sprintf("SSH 分层入口已加载 %d 条 Include", len(ov.Includes)),
			Detail:   fmt.Sprintf("当前解析出 %d 个主机块（默认本机写入：%s）", len(ov.Hosts), r.Paths.CollapseHome(ov.DefaultLocalFile)),
		})
	}

	if info, err := os.Stat(r.Paths.SSHDir); err == nil {
		perm := info.Mode().Perm()
		if perm&0o077 != 0 {
			add(CheckItem{
				ID:         "ssh-dir-perm",
				Category:   "ssh",
				Status:     "warn",
				Title:      "~/.ssh 目录权限过宽",
				Detail:     fmt.Sprintf("当前权限 %04o，OpenSSH 推荐 0700", perm),
				Suggestion: "执行 chmod 700 ~/.ssh",
			})
		}
	}

	// Check orphan files.
	for _, orphan := range ov.OrphanFiles {
		add(CheckItem{
			ID:         "ssh-orphan-" + orphan.Kind,
			Category:   "ssh",
			Status:     "warn",
			Title:      "发现未生效的 SSH 配置文件：" + orphan.DisplayPath,
			Detail:     orphan.Summary,
			Suggestion: "可在 SSH 页面一键迁入或接入 ~/.ssh/config.local",
		})
	}

	// Check if ssh -G localhost succeeds.
	if _, err := r.SSH.ResolveHost("localhost"); err != nil {
		add(CheckItem{
			ID:       "ssh-syntax",
			Category: "ssh",
			Status:   "error",
			Title:    "OpenSSH 配置语法校验未通过",
			Detail:   err.Error(),
		})
	} else {
		add(CheckItem{
			ID:       "ssh-syntax",
			Category: "ssh",
			Status:   "ok",
			Title:    "OpenSSH 配置语法校验通过",
			Detail:   "ssh -F ~/.ssh/config -G 解析正常",
		})
	}
}

func (r *Runner) checkTunnels(add func(CheckItem)) {
	tunnels, err := r.Tunnel.List()
	if err != nil {
		return
	}
	running, stale := 0, 0
	for _, t := range tunnels {
		if t.Status == "running" {
			running++
		} else {
			stale++
		}
	}
	if stale > 0 {
		add(CheckItem{
			ID:         "ssh-tunnels",
			Category:   "tunnel",
			Status:     "warn",
			Title:      fmt.Sprintf("SSH 隧道：%d 个运行中，%d 个已失效 (stale)", running, stale),
			Detail:     fmt.Sprintf("目录：%s", filepath.Base(r.Paths.TunnelDir)),
			Suggestion: "可在隧道页面一键重连或清理失效条目",
		})
	} else {
		add(CheckItem{
			ID:       "ssh-tunnels",
			Category: "tunnel",
			Status:   "ok",
			Title:    fmt.Sprintf("SSH 隧道状态正常（%d 个运行中）", running),
			Detail:   fmt.Sprintf("兼容 ~/.ssh/tunnels 协议，共 %d 条记录", len(tunnels)),
		})
	}
}
