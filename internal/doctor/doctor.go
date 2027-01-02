// Package doctor aggregates diagnostic health checks across Git, SSH, 1Password, and tunnels.
package doctor

import (
	"fmt"
	"os"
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
	// Command fixes the problem in a terminal, for problems no page can fix.
	Command string `json:"command,omitempty"`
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
			Title:      "默认的 Git 身份没填完整",
			Detail:     "缺少名字或邮箱，提交代码时 Git 会报错或用错身份",
			Suggestion: "在 Git 档案页填好默认身份，再应用到本机",
		})
	} else {
		add(CheckItem{
			ID:       "git-identity",
			Category: "git",
			Status:   "ok",
			Title:    "默认的 Git 身份",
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
				Title:    "提交签名：用 1Password",
				Detail:   "1Password 已就绪",
			})
		} else {
			add(CheckItem{
				ID:         "git-signing",
				Category:   "git",
				Status:     "warn",
				Title:      "1Password 还不能给提交签名",
				Detail:     onePasswordProblem(ov.Signing.OnePasswordBinReady),
				Suggestion: "打开 1Password，在 设置 → 开发者 里启用 SSH 代理；或者在 Git 档案页改用本地密钥",
			})
		}
	case "local":
		if ov.Signing.LocalKeyReady {
			add(CheckItem{
				ID:       "git-signing",
				Category: "git",
				Status:   "ok",
				Title:    "提交签名：用本地密钥",
				Detail:   ov.Signing.SigningKey,
			})
		} else {
			add(CheckItem{
				ID:         "git-signing",
				Category:   "git",
				Status:     "error",
				Title:      "签名用的密钥文件不存在，提交会失败",
				Detail:     "找不到 " + ov.Signing.SigningKey,
				Suggestion: "在 Git 档案页换一把密钥，或改用 1Password",
			})
		}
	default:
		add(CheckItem{
			ID:         "git-signing",
			Category:   "git",
			Status:     "warn",
			Title:      "提交没有签名",
			Detail:     "GitHub 上不会显示 Verified 标记",
			Suggestion: "需要的话，在 Git 档案页开启签名",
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
	rulesDetail := "没有设置"
	if n := len(ov.IncludeIfRules); n > 0 {
		rulesDetail = fmt.Sprintf("%d 条，写法都正常", n)
	}
	if len(brokenRules) > 0 {
		add(CheckItem{
			ID:         "git-includeif-wildmatch",
			Category:   "git",
			Status:     "warn",
			Title:      fmt.Sprintf("有 %d 条身份规则可能不生效", len(brokenRules)),
			Detail:     strings.Join(brokenRules, "；") + "：冒号后面直接写 `**` 匹配不到 `org/repo.git` 这样带斜杠的地址",
			Suggestion: "在 Git 档案页把结尾改成 `git@域名:*/**`，应用后用「检查仓库身份」看一下",
		})
	} else {
		add(CheckItem{
			ID:       "git-includeif-wildmatch",
			Category: "git",
			Status:   "ok",
			Title:    "按条件切换的身份规则",
			Detail:   rulesDetail,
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
			Title:      fmt.Sprintf("设置了 %d 个保存密码的方式", len(ov.CredentialHelpers)),
			Detail:     "Git 会依次问每一个：" + strings.Join(parts, " → "),
			Suggestion: "在 Git 档案页只保留需要的一个",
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
			Title:      "没有 ~/.ssh/config，这里的主机设置都不会生效",
			Detail:     err.Error(),
			Suggestion: "在终端里运行这条命令创建它",
			Command:    "mkdir -p ~/.ssh && echo 'Include ~/.ssh/config.local' >> ~/.ssh/config",
		})
	} else {
		add(CheckItem{
			ID:       "ssh-wrapper",
			Category: "ssh",
			Status:   "ok",
			Title:    "SSH 主机",
			Detail:   fmt.Sprintf("从 %d 个文件里读到 %d 段设置", len(ov.Includes), len(ov.Hosts)),
		})
	}

	if info, err := os.Stat(r.Paths.SSHDir); err == nil {
		perm := info.Mode().Perm()
		if perm&0o077 != 0 {
			add(CheckItem{
				ID:         "ssh-dir-perm",
				Category:   "ssh",
				Status:     "warn",
				Title:      "~/.ssh 目录别的用户也能访问",
				Detail:     fmt.Sprintf("当前权限是 %04o，应该是 0700", perm),
				Suggestion: "在终端里运行这条命令",
				Command:    "chmod 700 ~/.ssh",
			})
		}
	}

	// Check orphan files.
	for _, orphan := range ov.OrphanFiles {
		add(CheckItem{
			ID:         "ssh-orphan-" + orphan.Kind,
			Category:   "ssh",
			Status:     "warn",
			Title:      orphan.DisplayPath + " 没有生效",
			Detail:     orphan.Summary,
			Suggestion: "在 SSH 主机页一键接入",
		})
	}

	// Check if ssh -G localhost succeeds.
	if _, err := r.SSH.ResolveHost("localhost"); err != nil {
		add(CheckItem{
			ID:       "ssh-syntax",
			Category: "ssh",
			Status:   "error",
			Title:    "SSH 配置有写错的地方，ssh 命令会报错",
			Detail:   err.Error(),
		})
	} else {
		add(CheckItem{
			ID:       "ssh-syntax",
			Category: "ssh",
			Status:   "ok",
			Title:    "SSH 配置写法",
			Detail:   "ssh 能正常读取",
		})
	}
}

func (r *Runner) checkTunnels(add func(CheckItem)) {
	tunnels, err := r.Tunnel.List()
	if err != nil {
		return
	}
	running := 0
	var dropped []string
	for _, t := range tunnels {
		switch t.Status {
		case "running":
			running++
		case "stale":
			dropped = append(dropped, t.Name)
		}
	}
	if len(dropped) > 0 {
		add(CheckItem{
			ID:         "ssh-tunnels",
			Category:   "tunnel",
			Status:     "warn",
			Title:      fmt.Sprintf("%d 条隧道断开了", len(dropped)),
			Detail:     strings.Join(dropped, "、"),
			Suggestion: "电脑重启或断网后需要重新连接，在 SSH 隧道页可以一次全部连上",
		})
	} else {
		add(CheckItem{
			ID:       "ssh-tunnels",
			Category: "tunnel",
			Status:   "ok",
			Title:    "SSH 隧道",
			Detail:   fmt.Sprintf("%d 条在运行，共 %d 条", running, len(tunnels)),
		})
	}
}

func onePasswordProblem(signerFound bool) string {
	if !signerFound {
		return "没有找到 1Password 的签名程序，可能还没安装 1Password"
	}
	return "1Password 的 SSH 代理没有运行"
}
