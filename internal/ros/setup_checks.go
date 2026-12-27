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
	case ROSVersion722, "7.22+":
		return ROSVersion722
	default:
		return ROSVersion725
	}
}

func parseMinorVersion(ver string) (int, int) {
	parts := strings.Split(strings.TrimSuffix(strings.TrimSpace(ver), "+"), ".")
	if len(parts) < 2 {
		return 7, 25
	}
	maj, err1 := strconv.Atoi(parts[0])
	min, err2 := strconv.Atoi(parts[1])
	if err1 != nil || err2 != nil {
		return 7, 25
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

func validateScriptFilename(raw string) (string, error) {
	name := strings.TrimSpace(raw)
	if name == "" {
		return "setup.rsc", nil
	}
	if len(name) > 64 {
		return "", fmt.Errorf("脚本文件名长度不能超过 64 个字符: %q", raw)
	}
	if strings.HasPrefix(name, ".") || strings.Contains(name, "..") || strings.ContainsAny(name, `/\ `+"\t\r\n\"'$") {
		return "", fmt.Errorf("脚本文件名只能是单层文件名，不能包含路径、空格或特殊符号: %q", raw)
	}
	if !strings.HasSuffix(name, ".rsc") || name == ".rsc" {
		return "", fmt.Errorf("脚本文件名必须以 .rsc 结尾且不能为空名称: %q", raw)
	}
	return name, nil
}

func checkLeadingTrailingWhitespaceWarning(label, val string) string {
	if val == "" || strings.TrimSpace(val) == val {
		return ""
	}
	return fmt.Sprintf("%s首尾包含空格，若为复制粘贴误带请检查或清除。", label)
}

func checkAdminPasswordWarning(adminUser, pwd string) string {
	if pwd == "" {
		return ""
	}
	lowerPwd := strings.ToLower(pwd)
	commonWeak := map[string]bool{
		"12345678": true, "123456789": true, "1234567890": true,
		"password": true, "password123": true, "admin123": true,
		"qwerty123": true, "abc12345": true, "iloveyou": true,
		"mikrotik": true, "routeros": true,
	}
	var issues []string
	if len([]rune(pwd)) < 8 {
		issues = append(issues, "长度少于 8 位")
	}
	if commonWeak[lowerPwd] {
		issues = append(issues, "命中常见弱口令")
	}
	if u := strings.ToLower(strings.TrimSpace(adminUser)); u != "" && strings.Contains(lowerPwd, u) {
		issues = append(issues, "包含管理员用户名")
	}
	hasLower, hasUpper, hasDigit, hasSymbol := false, false, false, false
	for _, r := range pwd {
		switch {
		case r >= 'a' && r <= 'z':
			hasLower = true
		case r >= 'A' && r <= 'Z':
			hasUpper = true
		case r >= '0' && r <= '9':
			hasDigit = true
		default:
			hasSymbol = true
		}
	}
	classes := 0
	for _, ok := range []bool{hasLower, hasUpper, hasDigit, hasSymbol} {
		if ok {
			classes++
		}
	}
	if classes < 2 {
		issues = append(issues, "字符种类单一（建议至少混合大小写、数字或符号中的两类）")
	}
	if len(issues) == 0 {
		return ""
	}
	return fmt.Sprintf("管理员密码强度偏弱：%s（仅提醒，不阻止生成）。", strings.Join(issues, "、"))
}

const deviceModeWarning = "RouterOS 7.17+ 出厂或升级后可能处于受限 device-mode（禁用 fetch / scheduler / email）；若执行 /tool fetch 或定时任务报错 not allowed by device-mode，请先执行 /system/device-mode/update mode=advanced 并按提示拔电重启或短按 Reset/Mode 键确认。"

func buildSetupWarnings(cfg SetupConfig, netCalc *NetworkCalc, emitEmail bool) []string {
	var warnings []string
	ver := normalizeTargetROSVersion(cfg.TargetROSVersion)

	if pwWarn := checkAdminPasswordWarning(cfg.AdminUser, cfg.AdminUserPassword); pwWarn != "" {
		warnings = append(warnings, pwWarn)
	}
	for _, item := range []struct {
		enabled bool
		label   string
		val     string
	}{
		{true, "管理员密码", cfg.AdminUserPassword},
		{cfg.WanMode == WanModePPPoE, "PPPoE 宽带密码", cfg.PPPoEPassword},
		{emitEmail, "Email 密码/授权码", cfg.EmailPassword},
		{cfg.EnableBackup && cfg.BackupEncrypt, "备份加密密码", cfg.BackupPassword},
		{cfg.EnableCFDDNS, "Cloudflare API Token", cfg.CFDDNSToken},
	} {
		if !item.enabled {
			continue
		}
		if w := checkLeadingTrailingWhitespaceWarning(item.label, item.val); w != "" {
			warnings = append(warnings, w)
		}
	}
	if cfg.EnableBackup && !emitEmail {
		warnings = append(warnings, "已开启自动备份，但未启用或未填全 Email SMTP 参数；备份脚本执行时将无法发送邮件。")
	}
	if cfg.EnableBackup && BoolOr(cfg.BackupIncludeRSC, true) {
		warnings = append(warnings, "自动备份已勾选同时导出 .rsc（含 show-sensitive 明文配置），请注意保护收件邮箱安全。")
	}
	if cfg.EnableBackup || cfg.EnableCFDDNS {
		warnings = append(warnings, deviceModeWarning)
	}
	if cfg.EnableCFDDNS && !BoolOr(cfg.EnableLogFilter, true) {
		warnings = append(warnings, "已开启 Cloudflare DDNS（默认 2m 快检），建议同时开启「日志降噪 (info,!fetch)」以免日志刷屏。")
	}
	if cfg.EnableCFDDNS && (strings.TrimSpace(cfg.CFDDNSZoneID) == "" || cfg.CFDDNSToken == "") {
		warnings = append(warnings, "Cloudflare DDNS 的 Zone ID 或 API Token 当前留空，脚本内已使用占位符，生效前请在路由器上编辑 cf-ddns-env。")
	}
	if cfg.EnableCFDDNS && BoolOr(cfg.CFDDNSRecordV4, true) && BoolOr(cfg.CFDDNSSyncPubIP, true) {
		v4Pub := strings.TrimSpace(cfg.CFDDNSV4PubList)
		if v4Pub == "" {
			v4Pub = "pub_ip"
		}
		v4Cache := strings.TrimSpace(cfg.CFDDNSV4CacheList)
		if v4Cache == "" {
			v4Cache = "pub_ip_cf"
		}
		if v4Pub == v4Cache {
			warnings = append(warnings, fmt.Sprintf("Cloudflare DDNS 的 IPv4 公网列表与缓存列表同名 (%s)，已自动跳过同步以免覆盖缓存比对。", v4Pub))
		}
	}
	if BoolOr(cfg.EnableFirewall, true) && BoolOr(cfg.EnableUPnPDrop, true) && cfg.EnableUPnP && strings.TrimSpace(cfg.UPnPWhitelist) == "" {
		warnings = append(warnings, "已开启 UPnP 与防火墙「限制非白名单 UPnP 请求」，但 upnplist 白名单为空，内网设备将无法发起 UPnP 映射。")
	}
	if BoolOr(cfg.EnableServices, true) {
		wl, wlErr := parseMgmtWhitelist(cfg.MgmtWhitelist)
		hasPublicPort := !BoolOr(cfg.SSHLanOnly, false) || !BoolOr(cfg.WWWLanOnly, true) || !BoolOr(cfg.WinboxLanOnly, false)
		if !hasPublicPort && !BoolOr(cfg.DisableLegacySvcs, true) {
			for _, svc := range cfg.ExtraServices {
				if svc.Enabled && !BoolOr(svc.LanOnly, true) {
					hasPublicPort = true
					break
				}
			}
		}
		if cfg.EnableMgmtModeSwitch && hasPublicPort {
			if wlErr == nil && wl.hasEntries() {
				warnings = append(warnings, fmt.Sprintf("已开启「白名单与防爆破」双规则预埋（初始模式 %s）：两套规则均写入路由器，后续可通过 :global mgmtMode 与 /system script run mgmt-mode 热切换。", effectiveMgmtDefaultMode(cfg)))
			}
		} else if wlErr == nil && wl.hasEntries() && hasPublicPort {
			if wl.hasV4() {
				warnings = append(warnings, "已配置公网管理白名单 (mgmt_whitelist)：非 LAN 管理端口仅放行白名单来源（并跳过全网防爆破），请确保保留至少一个稳定出口 IP 或跳板机以免锁门。")
			} else {
				warnings = append(warnings, "已填写公网管理白名单，但未包含 IPv4 地址或域名；IPv4 公网管理端口已保持关闭（仅限内网 LAN 访问）。")
			}
			if cfg.EnableIPv6 && BoolOr(cfg.IPv6EnableFirewall, true) && BoolOr(cfg.IPv6DropNonLAN, true) && !wl.hasV6() {
				warnings = append(warnings, "已填写公网管理白名单，但未包含 IPv6 地址或域名；IPv6 公网管理端口已保持关闭（仅限内网 LAN 访问）。")
			}
		} else {
			if !BoolOr(cfg.WWWLanOnly, true) {
				if BoolOr(cfg.EnableMgmtBruteForceGuard, true) {
					warnings = append(warnings, fmt.Sprintf("Web 管理端口 (%s) 当前允许公网访问且为明文 HTTP，未纳入连接限频以防浏览器并发误封；如只需内网管理，建议勾选「仅允许内网 LAN」。", cfg.WWWPort))
				} else {
					warnings = append(warnings, fmt.Sprintf("Web 管理端口 (%s) 当前允许公网访问；如只需内网管理，建议勾选「仅允许内网 LAN」。", cfg.WWWPort))
				}
			}
			if !BoolOr(cfg.WinboxLanOnly, false) {
				warnings = append(warnings, fmt.Sprintf("Winbox 管理端口 (%s) 当前允许公网访问。", cfg.WinboxPort))
			}
		}
	}
	if cfg.EnableSSHConfig && cfg.SSHKnownHostsValidation != nil && !rosVersionAtLeast(ver, ROSVersion725) {
		warnings = append(warnings, fmt.Sprintf("目标版本 %s+ 低于 7.25，已自动跳过 known-hosts-validation 参数以防脚本报错。", ver))
	}
	if cfg.EnableIPv6 && BoolOr(cfg.EnableFastTrack, true) && !rosVersionAtLeast(ver, ROSVersion718) {
		warnings = append(warnings, fmt.Sprintf("目标版本 %s+ 低于 7.18，已自动跳过 fasttrack6 规则。", ver))
	}
	if cfg.EnableModemAccess && cfg.WanMode == WanModeDHCP {
		warnings = append(warnings, "已开启「光猫管理访问」，但当前 WAN 模式为 DHCP 客户端，物理 WAN 口已由上级分配地址，已跳过静态光猫 IP 配置。")
	}
	if cfg.EnableLanRoutes && len(cfg.LanRoutes) == 0 && len(cfg.StaticRoutes) == 0 {
		warnings = append(warnings, "已开启「跨网段旁路路由与静态路由」，但未添加任何路由条目，已跳过生成。")
	}
	if netCalc != nil {
		if routerIP := routerIPFromCalc(*netCalc); routerIP != "" {
			for _, part := range strings.Split(cfg.DNSServer, ",") {
				if strings.TrimSpace(part) == routerIP {
					warnings = append(warnings, fmt.Sprintf("路由器上游 DNS 包含本机管理 IP (%s)，可能导致 DNS 递归死循环；终端缓存 DNS 请将「DHCP 下发 DNS」留空，上游 DNS 请填写公网或上级 DNS。", routerIP))
					break
				}
			}
		}
	}
	if !BoolOr(cfg.SelfDeleteScript, true) {
		scriptName, err := validateScriptFilename(cfg.ScriptFilename)
		if err != nil {
			scriptName = "setup.rsc"
		}
		warnings = append(warnings, fmt.Sprintf("已关闭脚本收尾自清理；%s 含明文密码，请在初始化验证完成后手动执行 /file remove [find name=%q]。", scriptName, scriptName))
	}
	return warnings
}

func buildPortMappingSetupWarnings(cfg SetupConfig, opts SetupOptions) []string {
	if !opts.IncludePortMapping {
		return nil
	}
	if len(opts.PortMapping.Mappings) == 0 {
		return []string{"已勾选一并写入端口映射，但当前没有已选条目，已跳过。"}
	}

	var warnings []string
	pmSubnet := strings.TrimSpace(opts.PortMapping.Subnet)
	pmBridge := strings.TrimSpace(opts.PortMapping.Bridge)
	pmAddrList := strings.TrimSpace(opts.PortMapping.AddressList)

	if pmSubnet != "" && pmSubnet != strings.TrimSpace(cfg.Subnet) {
		warnings = append(warnings, fmt.Sprintf("端口映射使用的内网网段 (%s) 与初始化配置 (%s) 不一致，请确认是否符合预期。", pmSubnet, cfg.Subnet))
	}
	if pmBridge != "" && pmBridge != strings.TrimSpace(cfg.BrName) {
		warnings = append(warnings, fmt.Sprintf("端口映射使用的内网网桥 (%s) 与初始化配置 (%s) 不一致，请确认目标网桥名称。", pmBridge, cfg.BrName))
	}

	if pmAddrList != "" {
		cfMaintainsPubList := cfg.EnableCFDDNS && BoolOr(cfg.CFDDNSRecordV4, true) && BoolOr(cfg.CFDDNSSyncPubIP, true)
		if !cfMaintainsPubList {
			warnings = append(warnings, fmt.Sprintf("已附带端口映射规则，但当前未开启 Cloudflare DDNS 同步公网 IPv4 列表；重置后地址列表 %s 将为空，需另行写入公网 IP 后端口映射才生效。", pmAddrList))
		} else {
			v4Pub := strings.TrimSpace(cfg.CFDDNSV4PubList)
			if v4Pub == "" {
				v4Pub = "pub_ip"
			}
			v4Cache := strings.TrimSpace(cfg.CFDDNSV4CacheList)
			if v4Cache == "" {
				v4Cache = "pub_ip_cf"
			}
			if v4Pub == v4Cache {
				warnings = append(warnings, fmt.Sprintf("Cloudflare DDNS 因公网列表与缓存列表同名 (%s) 已跳过同步，端口映射引用的 %s 需另行维护。", v4Pub, pmAddrList))
			} else if pmAddrList != v4Pub {
				warnings = append(warnings, fmt.Sprintf("端口映射引用的公网地址列表 (%s) 与 Cloudflare DDNS 同步的列表 (%s) 不一致，请确认路由器上会维护 %s。", pmAddrList, v4Pub, pmAddrList))
			}
		}
	}
	return warnings
}
