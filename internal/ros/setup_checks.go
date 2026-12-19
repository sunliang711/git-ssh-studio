package ros

import (
	"fmt"
	"strconv"
	"strings"
)

const (
	ROSVersion718 = "7.18"
	ROSVersion722 = "7.22"
	ROSVersion725 = "7.25"
)

// IntPtr returns a pointer to v.
func IntPtr(v int) *int {
	return &v
}

// IntOr dereferences p or returns fallback when p is nil.
func IntOr(p *int, fallback int) int {
	if p == nil {
		return fallback
	}
	return *p
}

func normalizeTargetROSVersion(raw string) string {
	switch strings.TrimSpace(raw) {
	case ROSVersion718, "7.18+":
		return ROSVersion718
	case ROSVersion725, "7.25+":
		return ROSVersion725
	default:
		return ROSVersion722
	}
}

func parseMinorVersion(ver string) (int, int) {
	parts := strings.Split(strings.TrimSuffix(strings.TrimSpace(ver), "+"), ".")
	if len(parts) < 2 {
		return 7, 22
	}
	maj, err1 := strconv.Atoi(parts[0])
	min, err2 := strconv.Atoi(parts[1])
	if err1 != nil || err2 != nil {
		return 7, 22
	}
	return maj, min
}

func rosVersionAtLeast(target, required string) bool {
	tm, tn := parseMinorVersion(normalizeTargetROSVersion(target))
	rm, rn := parseMinorVersion(required)
	if tm != rm {
		return tm > rm
	}
	return tn >= rn
}

func wrapOptionalStep(label, body string) string {
	trimmed := strings.TrimSpace(body)
	if trimmed == "" {
		return ""
	}
	var b strings.Builder
	fmt.Fprintf(&b, ":do {\n")
	for _, ln := range strings.Split(trimmed, "\n") {
		if ln == "" {
			b.WriteByte('\n')
		} else {
			b.WriteString("  " + ln + "\n")
		}
	}
	fmt.Fprintf(&b, "  :log info \"ros-setup: %s ok\"\n", label)
	fmt.Fprintf(&b, "} on-error={\n  :log error \"ros-setup: %s failed\"\n}\n", label)
	return b.String()
}

func buildSetupWarnings(cfg SetupConfig, emitEmail bool) []string {
	var warnings []string
	ver := normalizeTargetROSVersion(cfg.TargetROSVersion)

	if cfg.EnableBackup && !emitEmail {
		warnings = append(warnings, "已开启自动备份，但未启用或未填全 Email SMTP 参数；备份脚本执行时将无法发送邮件。")
	}
	if cfg.EnableBackup && BoolOr(cfg.BackupIncludeRSC, true) {
		warnings = append(warnings, "自动备份已勾选同时导出 .rsc（含 show-sensitive 明文配置），请注意保护收件邮箱安全。")
	}
	if cfg.EnableCFDDNS && !cfg.EnableLogFilter {
		warnings = append(warnings, "已开启 Cloudflare DDNS（默认 2m 快检），建议同时开启「日志降噪 (info,!fetch)」以免日志刷屏。")
	}
	if cfg.EnableCFDDNS && (strings.TrimSpace(cfg.CFDDNSZoneID) == "" || strings.TrimSpace(cfg.CFDDNSToken) == "") {
		warnings = append(warnings, "Cloudflare DDNS 的 Zone ID 或 API Token 当前留空，脚本内已使用占位符，生效前请在路由器上编辑 cf-ddns-env。")
	}
	if BoolOr(cfg.EnableFirewall, true) && BoolOr(cfg.EnableUPnPDrop, true) && cfg.EnableUPnP && strings.TrimSpace(cfg.UPnPWhitelist) == "" {
		warnings = append(warnings, "已开启 UPnP 与防火墙「限制非白名单 UPnP 请求」，但 upnplist 白名单为空，内网设备将无法发起 UPnP 映射。")
	}
	if BoolOr(cfg.EnableServices, true) && !BoolOr(cfg.WWWLanOnly, true) {
		warnings = append(warnings, fmt.Sprintf("Web 管理端口 (%s) 当前允许公网访问；如只需内网管理，建议勾选「仅允许内网 LAN」。", cfg.WWWPort))
	}
	if BoolOr(cfg.EnableServices, true) && !BoolOr(cfg.WinboxLanOnly, false) {
		warnings = append(warnings, fmt.Sprintf("Winbox 管理端口 (%s) 当前允许公网访问。", cfg.WinboxPort))
	}
	if cfg.EnableSSHConfig && cfg.SSHKnownHostsValidation != nil && !rosVersionAtLeast(ver, ROSVersion725) {
		warnings = append(warnings, fmt.Sprintf("目标版本 %s+ 低于 7.25，已自动跳过 known-hosts-validation 参数以防脚本报错。", ver))
	}
	if cfg.EnableIPv6 && BoolOr(cfg.EnableFastTrack, true) && !rosVersionAtLeast(ver, ROSVersion718) {
		warnings = append(warnings, fmt.Sprintf("目标版本 %s+ 低于 7.18，已自动跳过 fasttrack6 规则。", ver))
	}
	if !BoolOr(cfg.SelfDeleteScript, true) {
		warnings = append(warnings, "已关闭脚本收尾自清理；setup.rsc 含明文密码，请在初始化验证完成后手动执行 /file remove [find name=\"setup.rsc\"]。")
	}
	return warnings
}
