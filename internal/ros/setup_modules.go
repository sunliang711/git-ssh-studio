package ros

import (
	"fmt"
	"strconv"
	"strings"
)

var legacyServiceNames = []string{"telnet", "ftp", "api", "api-ssl", "reverse-proxy"}

// normalizeDNSCacheSize converts human-friendly sizes (e.g. "10M", "10MB", "10MiB", "4096K")
// into RouterOS KiB syntax so "10M" becomes "10240KiB" instead of 10,000,000 KiB.
func normalizeDNSCacheSize(raw string) (string, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "10240KiB", nil
	}
	upper := strings.ToUpper(s)
	var mult int64 = 1
	var numStr string
	switch {
	case strings.HasSuffix(upper, "MIB"):
		mult = 1024
		numStr = strings.TrimSpace(upper[:len(upper)-3])
	case strings.HasSuffix(upper, "MB"):
		mult = 1024
		numStr = strings.TrimSpace(upper[:len(upper)-2])
	case strings.HasSuffix(upper, "M"):
		mult = 1024
		numStr = strings.TrimSpace(upper[:len(upper)-1])
	case strings.HasSuffix(upper, "KIB"):
		mult = 1
		numStr = strings.TrimSpace(upper[:len(upper)-3])
	case strings.HasSuffix(upper, "KB"):
		mult = 1
		numStr = strings.TrimSpace(upper[:len(upper)-2])
	case strings.HasSuffix(upper, "K"):
		mult = 1
		numStr = strings.TrimSpace(upper[:len(upper)-1])
	default:
		mult = 1
		numStr = upper
	}
	n, err := strconv.ParseInt(numStr, 10, 64)
	if err != nil || n <= 0 {
		return "", fmt.Errorf("无效的 dnsCacheSize %q，示例: 10M、4096KiB", raw)
	}
	kib := n * mult
	if kib < 512 {
		return "", fmt.Errorf("dnsCacheSize 至少需要 512KiB: %q", raw)
	}
	return fmt.Sprintf("%dKiB", kib), nil
}

var badIPv6Entries = []struct {
	address string
	comment string
}{
	{"::/128", "defconf: unspecified address"},
	{"::1/128", "defconf: lo"},
	{"fec0::/10", "defconf: site-local"},
	{"::ffff:0.0.0.0/96", "defconf: ipv4-mapped"},
	{"::/96", "defconf: ipv4 compat"},
	{"100::/64", "defconf: discard only"},
	{"2001:db8::/32", "defconf: documentation"},
	{"2001:10::/28", "defconf: ORCHID"},
	{"3ffe::/16", "defconf: 6bone"},
	{"::224.0.0.0/100", "defconf: other"},
	{"::127.0.0.0/104", "defconf: other"},
	{"::/104", "defconf: other"},
	{"::255.0.0.0/104", "defconf: other"},
}

// GenerateSetupSnippet produces a paste-ready RouterOS command snippet for a single setup module.
func GenerateSetupSnippet(cfg SetupConfig, opts SetupSnippetOptions) (*SetupSnippetResult, error) {
	cfg = WithSetupDefaults(cfg)
	mod := strings.ToLower(strings.TrimSpace(opts.Module))

	switch mod {
	case ModuleLanDHCP:
		netCalc, err := CalculateNetwork(cfg.Subnet)
		if err != nil {
			return nil, err
		}
		netCalc, err = applyCustomNetworkOverrides(netCalc, cfg.RouterIP, cfg.DHCPGateway, cfg.DHCPPoolStart, cfg.DHCPPoolEnd)
		if err != nil {
			return nil, err
		}
		script, err := buildSetupInterfacesAndLanDHCP(cfg, netCalc, false, opts.IncludeBridge, true)
		if err != nil {
			return nil, err
		}
		routesSync, err := buildLanRoutesResyncBlock(cfg, netCalc)
		if err != nil {
			return nil, err
		}
		script += routesSync
		warnings := []string{
			"已跳过物理网口重命名，避免正在运行的路由器瞬间断网。",
			fmt.Sprintf("已采用幂等原地更新：若网桥 %s 上已有地址池、DHCP Server 或管理 IP 将直接原地更新，重复执行不会产生冲突；如路由器已存在网桥 %s，请保持「包含创建网桥」关闭（开启时也会自动判重跳过）。", cfg.BrName, cfg.BrName),
		}
		if routesSync != "" {
			warnings = append(warnings, "若路由器上已有本工具生成的跨网段旁路路由，会按当前网段与网关同步重建 Option 121、静态路由与 raw notrack。")
		} else {
			warnings = append(warnings, "若路由器上已配置跨网段旁路路由 (Option 121)，修改网段后请再生成并执行「跨网段旁路与静态路由」片段。")
		}
		warnings = append(warnings, "修改网段后，端口映射的回流规则仍指向旧网段，请重新生成并执行端口映射脚本。")
		return &SetupSnippetResult{
			Module:   ModuleLanDHCP,
			Title:    "内网 LAN 与 DHCP",
			Script:   strings.TrimSpace(script) + "\n",
			Warnings: warnings,
			Network:  &netCalc,
		}, nil

	case ModuleWAN:
		if err := validateWanMode(cfg.WanMode); err != nil {
			return nil, err
		}
		if cfg.WanMode == WanModePPPoE {
			if cfg.PPPoEUser == "" {
				return nil, fmt.Errorf("缺少必填项: pppoeUser")
			}
			if cfg.PPPoEPassword == "" {
				return nil, fmt.Errorf("缺少必填项: pppoePassword")
			}
		}
		script, err := buildWANBlock(cfg, true)
		if err != nil {
			return nil, err
		}
		warnings := []string{
			fmt.Sprintf("当前绑定的 WAN 物理口名称为 %s，如与目标路由器实际网口名不同请先修改再粘贴。", effectiveWanEthName(cfg)),
			"已采用幂等更新：WAN 接口、NAT 与光猫规则均支持重复执行，参数未变化时不会强行断开重建。",
		}
		if cfg.WanMode == WanModePPPoE {
			if w := checkLeadingTrailingWhitespaceWarning("PPPoE 宽带密码", cfg.PPPoEPassword); w != "" {
				warnings = append(warnings, w)
			}
		}
		if cfg.EnableModemAccess {
			if cfg.WanMode == WanModeDHCP {
				warnings = append(warnings, "当前 WAN 模式为 DHCP 客户端，物理 WAN 口已由上级分配地址，已跳过静态光猫管理 IP 配置。")
			} else {
				addrCIDR, netCIDR, _ := validateModemAccess(cfg)
				warnings = append(warnings, fmt.Sprintf("已在物理 WAN 口 %s 挂载光猫管理 IP (%s) 并对 %s 启用 masquerade，不影响 PPPoE 拨号。", effectiveWanEthName(cfg), addrCIDR, netCIDR))
			}
		}
		return &SetupSnippetResult{
			Module:   ModuleWAN,
			Title:    "外网接入 (WAN)",
			Script:   strings.TrimSpace(script) + "\n",
			Warnings: warnings,
		}, nil

	case ModuleAdmin:
		if cfg.AdminUserPassword == "" {
			return nil, fmt.Errorf("缺少必填项: adminUserPassword")
		}
		script, err := buildAdminBlock(cfg, true)
		if err != nil {
			return nil, err
		}
		warnings := []string{
			"已支持幂等执行：账号不存在时自动创建，已存在时直接更新密码与 full 权限。",
			"粘贴后请新开一个 SSH/Winbox 会话验证新账号能正常登录，再关闭当前会话。",
		}
		if cfg.AdminUser == defaultAdminUser {
			warnings = append(warnings, "当前管理员用户名为默认 admin：会修改现有 admin 的密码，不会禁用它（已禁用的会重新启用）；admin 最容易被暴力破解，建议改用其他用户名。")
		}
		if w := checkLeadingTrailingWhitespaceWarning("管理员密码", cfg.AdminUserPassword); w != "" {
			warnings = append(warnings, w)
		}
		return &SetupSnippetResult{
			Module:   ModuleAdmin,
			Title:    "管理员账号",
			Script:   strings.TrimSpace(script) + "\n",
			Warnings: warnings,
		}, nil

	case ModuleServices:
		publicRules, guardPorts, wl, err := collectServiceRulesAndGuard(cfg)
		if err != nil {
			return nil, err
		}
		var b strings.Builder
		listsBlock, err := buildInterfaceListsBlock(cfg, true, len(publicRules) > 0)
		if err != nil {
			return nil, err
		}
		b.WriteString("# 0. 确保 LAN / WAN 接口列表已存在\n")
		b.WriteString(listsBlock + "\n")
		b.WriteString("# 1. 先清理旧的管理端口放行、防爆破规则、白名单与热切换脚本\n")
		b.WriteString(`/ip firewall filter remove [find chain=input comment~"^(mgmt bruteforce|allow (ssh|www|winbox|telnet|ftp|api|api-ssl|reverse-proxy) port)"]` + "\n")
		b.WriteString(`/ip firewall address-list remove [find list=mgmt_whitelist dynamic=no]` + "\n")
		b.WriteString(`/system script remove [find name="mgmt-mode"]` + "\n\n")

		fwRules, err := buildServicesFirewallRules(cfg, snippetPlacement(opts.PlaceBeforeZero))
		if err != nil {
			return nil, err
		}
		svcBlock, err := buildServicesConfigBlock(cfg)
		if err != nil {
			return nil, err
		}
		b.WriteString("# 2. 先写入白名单并放行非 LAN 管理端口（与全量脚本一致，默认已有 allow lan traffic 放行内网）\n")
		b.WriteString(fwRules)
		if cfg.EnableMgmtModeSwitch && len(publicRules) > 0 {
			includeIPv6Switch := cfg.EnableIPv6 && BoolOr(cfg.IPv6EnableFirewall, true) && BoolOr(cfg.IPv6DropNonLAN, true)
			modeScript, err := buildMgmtModeSwitchScriptBlock(cfg, includeIPv6Switch, false)
			if err != nil {
				return nil, err
			}
			b.WriteString("\n# 2.1 写入 RouterOS 变量热切换脚本 (mgmt-mode)\n")
			b.WriteString(modeScript)
		}
		b.WriteString("\n# 3. 再修改 /ip service 端口与启停\n")
		b.WriteString(svcBlock)
		if l2Block := buildL2AccessHardeningBlock(cfg); l2Block != "" {
			b.WriteString("\n# 4. 限制 MAC 管理与邻居发现仅限 LAN\n")
			b.WriteString(l2Block)
		}

		warnings := []string{
			"已按「清理旧规则 → 写入白名单/放行外网端口 → 再改服务端口」顺序生成，防止把自己锁在门外。",
			"片段假设路由器已有「允许 LAN 流量」规则（如全量脚本生成的 allow lan traffic 或出厂 defconf）；所有仅限内网的管理端口不再重复生成防火墙放行规则。",
		}
		if cfg.EnableMgmtModeSwitch && len(publicRules) > 0 {
			warnings = append(warnings, fmt.Sprintf("已预埋「白名单」与「防爆破」双套规则（默认模式 %s），并生成 RouterOS 热切换脚本 mgmt-mode（通过全局变量 :global mgmtMode 切换）。", effectiveMgmtDefaultMode(cfg)))
		} else if wl.hasEntries() {
			if wl.hasV4() {
				warnings = append(warnings, "已配置公网管理白名单 (mgmt_whitelist)：非 LAN 管理端口仅放行白名单内来源，已自动跳过全网阶梯防爆破。请确保保留至少一个稳定出口 IP 或跳板机以免锁门。")
			} else {
				warnings = append(warnings, "已填写公网管理白名单，但其中未包含 IPv4 地址或域名；IPv4 公网管理端口已保持关闭（仅限内网 LAN 访问）。")
			}
		} else if len(guardPorts) > 0 {
			warnings = append(warnings, fmt.Sprintf("已为公网非 Web 管理端口 (%s) 启用阶梯防爆破：%s 内第 %d 次新建连接起加入 blacklist 封禁 %s。",
				strings.Join(guardPorts, ","), cfg.MgmtGuardWindow, cfg.MgmtGuardMaxAttempts, cfg.MgmtGuardBanDuration))
		}
		if (!wl.hasEntries() || cfg.EnableMgmtModeSwitch) && !BoolOr(cfg.WWWLanOnly, true) {
			if BoolOr(cfg.EnableMgmtBruteForceGuard, true) {
				warnings = append(warnings, fmt.Sprintf("Web 管理端口 (%s) 当前允许公网访问且为明文 HTTP，未纳入连接限频以防浏览器并发误封；公网建议使用 VPN 或 SSH 转发。", cfg.WWWPort))
			} else {
				warnings = append(warnings, fmt.Sprintf("Web 管理端口 (%s) 当前未限制仅内网访问，公网也可访问。", cfg.WWWPort))
			}
		}
		if (!wl.hasEntries() || cfg.EnableMgmtModeSwitch) && !BoolOr(cfg.WinboxLanOnly, false) {
			warnings = append(warnings, fmt.Sprintf("Winbox 管理端口 (%s) 当前允许公网访问。", cfg.WinboxPort))
		}
		if cfg.EnableIPv6 && BoolOr(cfg.IPv6EnableFirewall, true) && BoolOr(cfg.IPv6DropNonLAN, true) {
			warnings = append(warnings, "当前配置已开启 IPv6 入站拦截；若调整了允许公网访问的管理端口或白名单，请同步重新生成「IPv6」模块片段以更新 IPv6 input 放行规则。")
		}
		return &SetupSnippetResult{
			Module:   ModuleServices,
			Title:    "常见管理服务端口",
			Script:   strings.TrimSpace(b.String()) + "\n",
			Warnings: warnings,
		}, nil

	case ModuleFirewall:
		listsBlock, err := buildInterfaceListsBlock(cfg, true, true)
		if err != nil {
			return nil, err
		}
		secBlock, err := buildSecurityAndFirewallBlock(cfg, securityFirewallOpts{
			includeUPnP:        true,
			includeIPv6Sync:    true,
			includeL2Hardening: true,
			cleanupDisabled:    true,
		})
		if err != nil {
			return nil, err
		}
		var b strings.Builder
		b.WriteString("# 0. 确保 LAN / WAN 接口列表已存在\n")
		b.WriteString(listsBlock + "\n")
		b.WriteString("# 1. 清理本工具管理的旧规则与列表，并整块重建服务、防火墙、FastTrack 与联动规则\n")
		b.WriteString(secBlock)

		warnings := []string{
			"已按「清理旧规则 → UPnP/白名单 → IPv4 input/forward 与 FastTrack → /ip service 端口」与全量脚本完全一致的顺序整块生成。",
			"清理仅匹配本工具规则的 comment 与地址列表（mgmt_whitelist/upnplist），不会删除您手工添加的其它防火墙规则；若有手工规则请确保排在 drop other traffic 之前。",
		}
		if !BoolOr(cfg.EnableFirewall, true) {
			warnings = append(warnings, "IPv4 防火墙已关闭：会移除本工具生成的全部 input/forward 防护规则，路由器的管理端口与 DNS 将直接暴露在公网，请确认已有其他防护。")
		} else if cfg.EnableMgmtModeSwitch {
			if _, guardPorts, _, gErr := collectServiceRulesAndGuard(cfg); gErr == nil && len(guardPorts) > 0 {
				warnings = append(warnings, fmt.Sprintf("已预埋「白名单」与「防爆破」双套规则（默认模式 %s），并生成 RouterOS 热切换脚本 mgmt-mode（通过全局变量 :global mgmtMode 切换）。", effectiveMgmtDefaultMode(cfg)))
			}
		} else if wl, wlErr := parseMgmtWhitelist(cfg.MgmtWhitelist); wlErr == nil && wl.hasEntries() {
			if wl.hasV4() {
				warnings = append(warnings, "已配置公网管理白名单 (mgmt_whitelist)：非 LAN 管理端口仅放行白名单来源，并跳过全网防爆破。")
			} else {
				warnings = append(warnings, "已填写公网管理白名单，但其中未包含 IPv4 地址或域名；IPv4 公网管理端口已保持关闭（仅限内网 LAN 访问）。")
			}
			if cfg.EnableIPv6 && BoolOr(cfg.IPv6EnableFirewall, true) && BoolOr(cfg.IPv6DropNonLAN, true) && !wl.hasV6() {
				warnings = append(warnings, "已配置公网管理白名单，但其中未包含 IPv6 地址或域名；IPv6 公网管理端口已保持关闭（仅限内网 LAN 访问）。")
			}
		} else if _, guardPorts, _, gErr := collectServiceRulesAndGuard(cfg); gErr == nil && len(guardPorts) > 0 {
			warnings = append(warnings, fmt.Sprintf("已为公网非 Web 管理端口 (%s) 启用阶梯防爆破：%s 内第 %d 次新建连接起加入 blacklist 封禁 %s。",
				strings.Join(guardPorts, ","), cfg.MgmtGuardWindow, cfg.MgmtGuardMaxAttempts, cfg.MgmtGuardBanDuration))
		}
		if cfg.EnableIPv6 && BoolOr(cfg.IPv6EnableFirewall, true) {
			warnings = append(warnings, "已同步重建 IPv6 防火墙 filter 规则（含服务放行/白名单及按版本门控的 fasttrack6）。")
		}
		return &SetupSnippetResult{
			Module:   ModuleFirewall,
			Title:    "服务、防火墙与加速（整块重建）",
			Script:   strings.TrimSpace(b.String()) + "\n",
			Warnings: warnings,
		}, nil

	case ModuleFastTrack:
		var b strings.Builder
		b.WriteString("# IPv4 FastTrack 加速\n")
		b.WriteString(buildIPv4FastTrackBlock(snippetPlacement(opts.PlaceBeforeZero), true))
		if opts.IncludeIPv6FT {
			b.WriteString("\n# IPv6 FastTrack 加速 (RouterOS 7.18+)\n")
			b.WriteString(buildIPv6FastTrackBlock(snippetPlacement(opts.PlaceBeforeZero), true))
		}
		warnings := []string{
			"FastTrack 流量会绕过部分 mangle / simple queue / IPsec 策略，如使用了复杂分流队列请按需排除标记连接。",
		}
		if opts.IncludeIPv6FT {
			warnings = append(warnings, "IPv6 FastTrack 需 RouterOS 7.18+（你的 shros 7.25.3 已验证支持）。")
		}
		return &SetupSnippetResult{
			Module:   ModuleFastTrack,
			Title:    "FastTrack 转发加速",
			Script:   strings.TrimSpace(b.String()) + "\n",
			Warnings: warnings,
		}, nil

	case ModuleIPv6:
		listsBlock, err := buildInterfaceListsBlock(cfg, true, cfg.WanMode == WanModePPPoE)
		if err != nil {
			return nil, err
		}
		script, err := buildIPv6Block(cfg, BoolOr(cfg.EnableFastTrack, true), true)
		if err != nil {
			return nil, err
		}
		v6Iface := effectiveIPv6Interface(cfg)
		warnings := []string{
			fmt.Sprintf("DHCPv6 Client 绑定在接口 %q，地址下发到网桥 %q；如目标路由器名称不同请先修改。", v6Iface, cfg.BrName),
			"基于 shros (RouterOS 7.25.3) 现网配置生成：开启前缀委派 (PD) + SLAAC + bad_ipv6 与基础防火墙。",
		}
		if !BoolOr(cfg.IPv6DropNonLAN, true) {
			warnings = append(warnings, "已关闭「拦截非 LAN 入站 IPv6」，公网可直接访问路由器及内网 IPv6 设备。")
		} else if BoolOr(cfg.IPv6EnableFirewall, true) && BoolOr(cfg.EnableServices, true) {
			if rules, rErr := collectServiceRules(cfg); rErr == nil {
				wl, wlErr := parseMgmtWhitelist(cfg.MgmtWhitelist)
				var v6PublicPorts []string
				for _, r := range rules {
					if !r.lanOnly {
						v6PublicPorts = append(v6PublicPorts, r.port)
					}
				}
				if len(v6PublicPorts) > 0 && wlErr == nil {
					if cfg.EnableMgmtModeSwitch {
						warnings = append(warnings, fmt.Sprintf("已按双规则预埋模式在 IPv6 input 链同时写入白名单与公网放行规则 (%s)，初始默认 %s，可由 RouterOS mgmt-mode 脚本同步切换。", strings.Join(v6PublicPorts, ","), effectiveMgmtDefaultMode(cfg)))
					} else if wl.hasEntries() {
						if wl.hasV6() {
							warnings = append(warnings, fmt.Sprintf("已按公网白名单 (mgmt_whitelist) 在 IPv6 input 链仅放行白名单来源访问 (%s)。", strings.Join(v6PublicPorts, ",")))
						} else {
							warnings = append(warnings, "已配置公网管理白名单，但其中未包含 IPv6 地址或域名；IPv6 公网管理端口已保持关闭（仅限内网 LAN 访问）。")
						}
					} else {
						warnings = append(warnings, fmt.Sprintf("已按管理端口策略在 IPv6 input 链放行公网访问端口 (%s)，且不挂接防爆破规则。", strings.Join(v6PublicPorts, ",")))
					}
				}
			}
		}
		return &SetupSnippetResult{
			Module:   ModuleIPv6,
			Title:    "IPv6 (DHCPv6 PD + SLAAC + 防火墙)",
			Script:   strings.TrimSpace(listsBlock+"\n"+script) + "\n",
			Warnings: warnings,
		}, nil

	case ModuleEmail:
		if strings.TrimSpace(cfg.EmailHost) == "" {
			return nil, fmt.Errorf("缺少必填项: emailHost")
		}
		if strings.TrimSpace(cfg.EmailUser) == "" {
			return nil, fmt.Errorf("缺少必填项: emailUser")
		}
		if cfg.EmailPassword == "" {
			return nil, fmt.Errorf("缺少必填项: emailPassword")
		}
		script, err := buildEmailBlock(cfg)
		if err != nil {
			return nil, err
		}
		warnings := []string{
			"粘贴完成后可用 `/tool e-mail send to=\"your@mail.com\" subject=\"ROS Test\" body=\"ok\"` 验证发送。",
		}
		if w := checkLeadingTrailingWhitespaceWarning("Email 密码/授权码", cfg.EmailPassword); w != "" {
			warnings = append(warnings, w)
		}
		return &SetupSnippetResult{
			Module:   ModuleEmail,
			Title:    "Email 邮件通知",
			Script:   strings.TrimSpace(script) + "\n",
			Warnings: warnings,
		}, nil

	case ModuleBackup:
		script, err := buildBackupBlock(cfg, true)
		if err != nil {
			return nil, err
		}
		warnings := []string{
			"运行前请确保路由器已配置好 `/tool e-mail` SMTP 参数。",
			deviceModeWarning,
		}
		if BoolOr(cfg.BackupIncludeRSC, true) {
			warnings = append(warnings, "已开启同时导出 .rsc 文本配置（含 show-sensitive），请注意妥善保管备份邮件。")
		}
		if cfg.BackupEncrypt {
			if w := checkLeadingTrailingWhitespaceWarning("备份加密密码", cfg.BackupPassword); w != "" {
				warnings = append(warnings, w)
			}
		}
		return &SetupSnippetResult{
			Module:   ModuleBackup,
			Title:    "自动备份 (Backup + Scheduler)",
			Script:   strings.TrimSpace(script) + "\n",
			Warnings: warnings,
		}, nil

	case ModuleTimeNTP:
		script, err := buildTimeNTPBlock(cfg, true)
		if err != nil {
			return nil, err
		}
		return &SetupSnippetResult{
			Module: ModuleTimeNTP,
			Title:  "时区与 NTP 对时",
			Script: strings.TrimSpace(script) + "\n",
			Warnings: []string{
				"时间准确对日志排查和按日期命名的自动备份文件非常重要。",
			},
		}, nil

	case ModuleSSH:
		script, err := buildSSHBlock(cfg, true, true)
		if err != nil {
			return nil, err
		}
		warnings := []string{
			fmt.Sprintf("公钥将绑定给管理员账号 %q，请确认该账号已在路由器上存在。", cfg.AdminUser),
		}
		if strings.TrimSpace(cfg.SSHPublicKey) != "" {
			warnings = append(warnings, "本工具只维护一把公钥，备注统一带 ros-setup: 前缀：更换密钥后重跑会自动删除带该前缀的旧公钥；手动添加的公钥，以及旧版本添加的无前缀公钥会保留，如需停用请在路由器上手动删除。")
		}
		return &SetupSnippetResult{
			Module:   ModuleSSH,
			Title:    "SSH 公钥与 SSH 参数",
			Script:   strings.TrimSpace(script) + "\n",
			Warnings: warnings,
		}, nil

	case ModuleUPnP:
		script, err := buildUPnPBlock(cfg, true)
		if err != nil {
			return nil, err
		}
		return &SetupSnippetResult{
			Module: ModuleUPnP,
			Title:  "UPnP 开关与白名单",
			Script: strings.TrimSpace(script) + "\n",
			Warnings: []string{
				fmt.Sprintf("UPnP 内部接口为 %q、外部接口为 %q，可配合防火墙「限制非白名单 UPnP 请求」使用。", cfg.BrName, effectiveWanOutInterface(cfg)),
			},
		}, nil

	case ModuleLogging:
		script, err := buildLogFilterBlock(cfg)
		if err != nil {
			return nil, err
		}
		return &SetupSnippetResult{
			Module: ModuleLogging,
			Title:  "日志降噪",
			Script: strings.TrimSpace(script) + "\n",
			Warnings: []string{
				"按 action=memory 且 topics 以 info 开头的规则原地修改，不会误删其他日志规则。",
			},
		}, nil

	case ModuleConntrack:
		script, err := buildConntrackBlock(cfg)
		if err != nil {
			return nil, err
		}
		return &SetupSnippetResult{
			Module: ModuleConntrack,
			Title:  "连接跟踪 UDP 超时",
			Script: strings.TrimSpace(script) + "\n",
			Warnings: []string{
				"缩短 udp-timeout 可加快回收失效 UDP 会话，若内网有对长空闲 UDP 敏感的服务请按需调大。",
			},
		}, nil

	case ModuleCFDDNS:
		script, err := buildCFDDNSBlock(cfg, true)
		if err != nil {
			return nil, err
		}
		fastDesc := "包含快检（默认 2m，本地 address-list 缓存比对）与每日兜底校准（默认 1d，直查 CF API）。"
		if BoolOr(cfg.CFDDNSSyncPubIP, true) && BoolOr(cfg.CFDDNSRecordV4, true) {
			v4Pub := strings.TrimSpace(cfg.CFDDNSV4PubList)
			if v4Pub == "" {
				v4Pub = "pub_ip"
			}
			fastDesc = fmt.Sprintf("包含快检（默认 2m，本地 address-list 缓存比对）与每日兜底校准（默认 1d，直查 CF API），并按需同步公网 IPv4 到 %s。", v4Pub)
		}
		warnings := []string{
			"凭据已通过 cf-ddns-env 脚本管理，业务逻辑合并为 ddns-cf-core（并保留 ddns-cf-fast / ddns-cf-sync 两个短触发脚本），每次运行都会重新加载凭据，修改 cf-ddns-env 后立即生效。",
			fastDesc,
		}
		if cfg.WanMode == WanModePPPoE && BoolOr(cfg.CFDDNSPPPOnUp, true) {
			warnings = append(warnings, fmt.Sprintf("PPPoE 模式下已挂载专用 profile (pppoe-cf-ddns) 的 on-up 触发器，重拨后延时 5 秒自动执行 ddns-cf-fast；首次切换 %s 的 profile 可能会触发一次重拨。", cfg.PPPoEName))
		}
		if BoolOr(cfg.CFDDNSSyncPubIP, true) && BoolOr(cfg.CFDDNSRecordV4, true) {
			v4Pub := strings.TrimSpace(cfg.CFDDNSV4PubList)
			if v4Pub == "" {
				v4Pub = "pub_ip"
			}
			v4Cache := strings.TrimSpace(cfg.CFDDNSV4CacheList)
			if v4Cache == "" {
				v4Cache = "pub_ip_cf"
			}
			if v4Pub == v4Cache {
				warnings = append(warnings, fmt.Sprintf("IPv4 公网列表与缓存列表同名 (%s)，已自动跳过同步以免覆盖缓存比对。", v4Pub))
			}
		}
		if strings.TrimSpace(cfg.CFDDNSZoneID) == "" || cfg.CFDDNSToken == "" {
			warnings = append(warnings, "Zone ID 或 API Token 当前留空，脚本内已使用占位符，请在粘贴后编辑 cf-ddns-env 填入真实凭据。")
		}
		if w := checkLeadingTrailingWhitespaceWarning("Cloudflare API Token", cfg.CFDDNSToken); w != "" {
			warnings = append(warnings, w)
		}
		warnings = append(warnings, deviceModeWarning)
		return &SetupSnippetResult{
			Module:   ModuleCFDDNS,
			Title:    "Cloudflare DDNS (双栈 + 兜底校准)",
			Script:   strings.TrimSpace(script) + "\n",
			Warnings: warnings,
		}, nil

	case ModuleLanRoutes:
		netCalc, err := CalculateNetwork(cfg.Subnet)
		if err != nil {
			return nil, err
		}
		netCalc, err = applyCustomNetworkOverrides(netCalc, cfg.RouterIP, cfg.DHCPGateway, cfg.DHCPPoolStart, cfg.DHCPPoolEnd)
		if err != nil {
			return nil, err
		}
		script, err := buildLanRoutesBlock(cfg, netCalc, true)
		if err != nil {
			return nil, err
		}
		if strings.TrimSpace(script) == "" {
			return nil, fmt.Errorf("请至少配置一条跨网段旁路路由或自定义静态路由")
		}
		warnings := []string{
			fmt.Sprintf("DHCP Option 121 会自动前置默认路由 0.0.0.0/0 → %s，确保兼容客户端不断网。", netCalc.Gateway),
		}
		hasNotrack := false
		for _, r := range cfg.LanRoutes {
			if BoolOr(r.RawNotrack, true) {
				hasNotrack = true
				break
			}
		}
		if hasNotrack {
			warnings = append(warnings, fmt.Sprintf("已为旁路目标网段生成 /ip firewall raw notrack（入接口 %s），避免非对称路由触发 conntrack 丢包。", cfg.BrName))
		}
		warnings = append(warnings, "已为路由与 notrack 条目统一添加 ros-setup: 前缀注释，修改或删减路由后重跑可自动清理旧条目。")
		return &SetupSnippetResult{
			Module:   ModuleLanRoutes,
			Title:    "跨网段旁路路由与静态路由",
			Script:   strings.TrimSpace(script) + "\n",
			Warnings: warnings,
			Network:  &netCalc,
		}, nil

	default:
		return nil, fmt.Errorf("不支持的模块: %q", opts.Module)
	}
}

func buildSetupInterfacesAndLanDHCP(cfg SetupConfig, netCalc NetworkCalc, includePortRename, includeBridge, idempotent bool) (string, error) {
	qBrName, err := QuoteROS(cfg.BrName)
	if err != nil {
		return "", err
	}
	qPoolName, err := QuoteROS(cfg.PoolName)
	if err != nil {
		return "", err
	}

	var b strings.Builder
	if includePortRename {
		fmt.Fprintf(&b, `{
  # 设置wan口使用几号口
  :local wanPort %d
  :local targetWan ("ether" . $wanPort)

  :foreach i in=[/interface ethernet find] do={
    :local curName [/interface ethernet get $i name]
    :local defName [/interface ethernet get $i default-name]
    :if ($curName ~ "[.](wan|lan)\$") do={
      :log info "Skip already renamed interface $curName"
    } else={
      :if ($defName = $targetWan) do={
        /interface ethernet set $i name="$defName.wan"
        :log info "Set $defName to WAN"
      } else={
        /interface ethernet set $i name="$defName.lan"
        :log info "Set $defName to LAN"
      }
    }
  }
}
`, cfg.WanPort)
	}

	if includeBridge {
		if idempotent {
			fmt.Fprintf(&b, "{ :if ([:len [/interface bridge find name=%s]] = 0) do={ /interface bridge add name=%s } }\n", qBrName, qBrName)
		} else {
			fmt.Fprintf(&b, "/interface bridge add name=%s\n", qBrName)
		}
		if includePortRename {
			fmt.Fprintf(&b, `  :foreach i in=[/interface ethernet find where name~".*[.]lan\$"] do={
    :local lanName [/interface ethernet get $i name]
    /interface bridge port add bridge=%s interface=$lanName
  }
`, qBrName)
		}
	}

	dhcpDNS, err := effectiveDHCPDNS(cfg, netCalc)
	if err != nil {
		return "", err
	}
	if idempotent {
		fmt.Fprintf(&b, `{
  :local same [/ip address find interface=%s address=%q]
  :if ([:len $same] > 0) do={
    /ip address set ($same->0) disabled=no comment="ros-setup: lan"
    :if ([:len $same] > 1) do={ :for i from=1 to=([:len $same] - 1) do={ /ip address remove ($same->$i) } }
    /ip address remove [find interface=%s comment="ros-setup: lan" address!=%q]
  } else={
    :local existing [/ip address find interface=%s comment="ros-setup: lan"]
    :if ([:len $existing] > 0) do={
      /ip address set ($existing->0) address=%s disabled=no
      :if ([:len $existing] > 1) do={ :for i from=1 to=([:len $existing] - 1) do={ /ip address remove ($existing->$i) } }
    } else={
      /ip address add address=%s interface=%s comment="ros-setup: lan"
    }
  }
}
`, qBrName, netCalc.AdminIP, qBrName, netCalc.AdminIP, qBrName, netCalc.AdminIP, netCalc.AdminIP, qBrName)
		fmt.Fprintf(&b, `{
  :local p [/ip pool find name=%s]
  :if ([:len $p] = 0) do={
    /ip pool add name=%s ranges=%s
  } else={
    /ip pool set ($p->0) ranges=%s
  }
}
`, qPoolName, qPoolName, netCalc.DHCPRange, netCalc.DHCPRange)
		fmt.Fprintf(&b, `{
  :local s [/ip dhcp-server find interface=%s]
  :if ([:len $s] = 0) do={
    /ip dhcp-server add address-pool=%s disabled=no interface=%s lease-time=%s
  } else={
    /ip dhcp-server set ($s->0) address-pool=%s disabled=no lease-time=%s
    :if ([:len $s] > 1) do={ :for i from=1 to=([:len $s] - 1) do={ /ip dhcp-server remove ($s->$i) } }
  }
}
`, qBrName, qPoolName, qBrName, cfg.LeaseTime, qPoolName, cfg.LeaseTime)
		fmt.Fprintf(&b, "/ip dhcp-server network remove [find comment=\"ros-setup: lan\" address!=%q]\n", netCalc.DHCPNetwork)
		fmt.Fprintf(&b, `{
  :local n [/ip dhcp-server network find address=%q]
  :if ([:len $n] = 0) do={
    /ip dhcp-server network add address=%s dns-server=%s gateway=%s comment="ros-setup: lan"
  } else={
    /ip dhcp-server network set ($n->0) dns-server=%s gateway=%s comment="ros-setup: lan"
    :if ([:len $n] > 1) do={ :for i from=1 to=([:len $n] - 1) do={ /ip dhcp-server network remove ($n->$i) } }
  }
}
`, netCalc.DHCPNetwork, netCalc.DHCPNetwork, dhcpDNS, netCalc.Gateway, dhcpDNS, netCalc.Gateway)
	} else {
		fmt.Fprintf(&b, "/ip address add address=%s interface=%s comment=\"ros-setup: lan\"\n", netCalc.AdminIP, qBrName)
		fmt.Fprintf(&b, "/ip pool add name=%s ranges=%s\n", qPoolName, netCalc.DHCPRange)
		fmt.Fprintf(&b, "/ip dhcp-server add address-pool=%s disabled=no interface=%s lease-time=%s\n", qPoolName, qBrName, cfg.LeaseTime)
		fmt.Fprintf(&b, "/ip dhcp-server network add address=%s dns-server=%s gateway=%s comment=\"ros-setup: lan\"\n", netCalc.DHCPNetwork, dhcpDNS, netCalc.Gateway)
	}
	if includeBridge {
		lanList, err := buildInterfaceListsBlock(cfg, true, false)
		if err != nil {
			return "", err
		}
		b.WriteString(lanList)
	}
	return b.String(), nil
}

func buildInterfaceListsBlock(cfg SetupConfig, includeLAN, includeWAN bool) (string, error) {
	var b strings.Builder
	if includeLAN {
		qBrName, err := QuoteROS(cfg.BrName)
		if err != nil {
			return "", err
		}
		b.WriteString(`{ :if ([:len [/interface list find name="LAN"]] = 0) do={ /interface list add name="LAN" } }` + "\n")
		fmt.Fprintf(&b, `{ :if ([:len [/interface list member find list="LAN" interface=%s]] = 0) do={ /interface list member add list="LAN" interface=%s } }`+"\n", qBrName, qBrName)
	}
	if includeWAN {
		wanEth := effectiveWanEthName(cfg)
		wanOut := effectiveWanOutInterface(cfg)
		qWanOut, err := QuoteROS(wanOut)
		if err != nil {
			return "", err
		}
		b.WriteString(`{ :if ([:len [/interface list find name="WAN"]] = 0) do={ /interface list add name="WAN" } }` + "\n")
		fmt.Fprintf(&b, `{ :if ([:len [/interface list member find list="WAN" interface=%s]] = 0) do={ /interface list member add list="WAN" interface=%s } }`+"\n", qWanOut, qWanOut)
		if wanEth != wanOut {
			qWanEth, err := QuoteROS(wanEth)
			if err != nil {
				return "", err
			}
			fmt.Fprintf(&b, `{ :if ([:len [/interface list member find list="WAN" interface=%s]] = 0) do={ /interface list member add list="WAN" interface=%s } }`+"\n", qWanEth, qWanEth)
		}
	}
	return b.String(), nil
}

func buildWANBlock(cfg SetupConfig, idempotent bool) (string, error) {
	qWanEth, err := QuoteROS(effectiveWanEthName(cfg))
	if err != nil {
		return "", err
	}

	var b strings.Builder
	if cfg.WanMode == WanModeDHCP {
		if idempotent {
			b.WriteString(`/ip firewall mangle remove [find chain=forward comment="pppoe clamp-to-pmtu"]` + "\n")
			b.WriteString(`:foreach old in=[/interface pppoe-client find comment="ros-setup: wan"] do={ :local oldName [/interface pppoe-client get $old name]; /interface list member remove [find list="WAN" interface=$oldName]; /interface pppoe-client remove $old }` + "\n")
			fmt.Fprintf(&b, `/ip dhcp-client remove [find comment="ros-setup: wan" interface!=%s]`+"\n", qWanEth)
			fmt.Fprintf(&b, `{
  :local c [/ip dhcp-client find interface=%s]
  :if ([:len $c] = 0) do={
    /ip dhcp-client add interface=%s disabled=no add-default-route=yes use-peer-dns=no comment="ros-setup: wan"
  } else={
    :local d ($c->0)
    :if ([/ip dhcp-client get $d disabled] || [:tostr [/ip dhcp-client get $d add-default-route]] != "yes" || [/ip dhcp-client get $d use-peer-dns] || [/ip dhcp-client get $d comment] != "ros-setup: wan") do={
      /ip dhcp-client set $d disabled=no add-default-route=yes use-peer-dns=no comment="ros-setup: wan"
    }
    :if ([:len $c] > 1) do={ :for i from=1 to=([:len $c] - 1) do={ /ip dhcp-client remove ($c->$i) } }
  }
}
`, qWanEth, qWanEth)
			wanList, err := buildInterfaceListsBlock(cfg, false, true)
			if err != nil {
				return "", err
			}
			b.WriteString(wanList)
			b.WriteString(`/ip firewall nat remove [find chain=srcnat action=masquerade comment="ros-setup: wan masquerade"]` + "\n")
			b.WriteString(`{ :if ([:len [/ip firewall nat find chain=srcnat action=masquerade out-interface-list="WAN" disabled=no]] = 0) do={ /ip firewall nat add chain=srcnat action=masquerade out-interface-list="WAN" comment="ros-setup: wan masquerade" } }` + "\n")
		} else {
			fmt.Fprintf(&b, "/ip dhcp-client remove [find interface=%s]\n", qWanEth)
			fmt.Fprintf(&b, "/ip dhcp-client add interface=%s disabled=no add-default-route=yes use-peer-dns=no comment=\"ros-setup: wan\"\n", qWanEth)
			wanList, err := buildInterfaceListsBlock(cfg, false, true)
			if err != nil {
				return "", err
			}
			b.WriteString(wanList)
			b.WriteString("/ip firewall nat add chain=srcnat action=masquerade out-interface-list=\"WAN\" comment=\"ros-setup: wan masquerade\"\n")
		}
	} else {
		qPPPoEUser, err := QuoteROS(cfg.PPPoEUser)
		if err != nil {
			return "", err
		}
		qPPPoEPass, err := QuoteROS(cfg.PPPoEPassword)
		if err != nil {
			return "", err
		}
		qPPPoEName, err := QuoteROS(cfg.PPPoEName)
		if err != nil {
			return "", err
		}
		profileArg, profileDiffers := "", ""
		if cfg.EnableCFDDNS && BoolOr(cfg.CFDDNSPPPOnUp, true) {
			b.WriteString(`{ :if ([:len [/ppp profile find name="pppoe-cf-ddns"]] = 0) do={ /ppp profile add name="pppoe-cf-ddns" change-tcp-mss=yes } }` + "\n")
			profileArg = ` profile="pppoe-cf-ddns"`
			profileDiffers = ` || [/interface pppoe-client get $c profile] != "pppoe-cf-ddns"`
		}
		if idempotent {
			b.WriteString(`/ip dhcp-client remove [find comment="ros-setup: wan"]` + "\n")
			fmt.Fprintf(&b, `:foreach old in=[/interface pppoe-client find comment="ros-setup: wan" name!=%s] do={ :local oldName [/interface pppoe-client get $old name]; /interface list member remove [find list="WAN" interface=$oldName]; /interface pppoe-client remove $old }`+"\n", qPPPoEName)
			// RouterOS before 7.25 redials on any pppoe-client set, even with identical values, so compare first.
			fmt.Fprintf(&b, `{
  :local p [/interface pppoe-client find name=%s]
  :if ([:len $p] = 0) do={
    /interface pppoe-client add disabled=no interface=%s user=%s password=%s add-default-route=yes use-peer-dns=no name=%s%s comment="ros-setup: wan"
  } else={
    :local c ($p->0)
    :if ([/interface pppoe-client get $c disabled] || [/interface pppoe-client get $c interface] != %s || [/interface pppoe-client get $c user] != %s || [/interface pppoe-client get $c password] != %s || ![/interface pppoe-client get $c add-default-route] || [/interface pppoe-client get $c use-peer-dns] || [/interface pppoe-client get $c comment] != "ros-setup: wan"%s) do={
      /interface pppoe-client set $c disabled=no interface=%s user=%s password=%s add-default-route=yes use-peer-dns=no%s comment="ros-setup: wan"
    }
  }
}
`, qPPPoEName, qWanEth, qPPPoEUser, qPPPoEPass, qPPPoEName, profileArg,
				qWanEth, qPPPoEUser, qPPPoEPass, profileDiffers,
				qWanEth, qPPPoEUser, qPPPoEPass, profileArg)
			wanList, err := buildInterfaceListsBlock(cfg, false, true)
			if err != nil {
				return "", err
			}
			b.WriteString(wanList)
			b.WriteString(`/ip firewall nat remove [find chain=srcnat action=masquerade comment="ros-setup: wan masquerade"]` + "\n")
			b.WriteString(`{ :if ([:len [/ip firewall nat find chain=srcnat action=masquerade out-interface-list="WAN" disabled=no]] = 0) do={ /ip firewall nat add chain=srcnat action=masquerade out-interface-list="WAN" comment="ros-setup: wan masquerade" } }` + "\n")
			b.WriteString(`/ip firewall mangle remove [find chain=forward comment="pppoe clamp-to-pmtu"]` + "\n")
			b.WriteString(`/ip firewall mangle add action=change-mss chain=forward comment="pppoe clamp-to-pmtu" new-mss=clamp-to-pmtu out-interface-list="WAN" protocol=tcp tcp-flags=syn tcp-mss=1453-65535` + "\n")
		} else {
			fmt.Fprintf(&b, "/interface pppoe-client add disabled=no interface=%s user=%s password=%s add-default-route=yes use-peer-dns=no name=%s%s comment=\"ros-setup: wan\"\n",
				qWanEth, qPPPoEUser, qPPPoEPass, qPPPoEName, profileArg)
			wanList, err := buildInterfaceListsBlock(cfg, false, true)
			if err != nil {
				return "", err
			}
			b.WriteString(wanList)
			b.WriteString("/ip firewall nat add chain=srcnat action=masquerade out-interface-list=\"WAN\" comment=\"ros-setup: wan masquerade\"\n")
			b.WriteString(`/ip firewall mangle add action=change-mss chain=forward comment="pppoe clamp-to-pmtu" new-mss=clamp-to-pmtu out-interface-list="WAN" protocol=tcp tcp-flags=syn tcp-mss=1453-65535` + "\n")
		}
	}
	modemBlock, err := buildModemAccessBlock(cfg, idempotent)
	if err != nil {
		return "", err
	}
	if modemBlock != "" {
		b.WriteString(modemBlock)
	}
	dnsCacheSize, err := normalizeDNSCacheSize(cfg.DNSCacheSize)
	if err != nil {
		return "", err
	}
	fmt.Fprintf(&b, "/ip dns set servers=%s allow-remote-requests=yes cache-size=%s\n", cfg.DNSServer, dnsCacheSize)
	return b.String(), nil
}

func isAllowedLegacyService(name string) bool {
	for _, n := range legacyServiceNames {
		if n == name {
			return true
		}
	}
	return false
}

func buildServicesConfigBlock(cfg SetupConfig) (string, error) {
	for _, p := range []struct {
		name string
		val  string
	}{
		{"sshPort", cfg.SSHPort},
		{"wwwPort", cfg.WWWPort},
		{"winboxPort", cfg.WinboxPort},
	} {
		if err := validatePort(p.name, p.val); err != nil {
			return "", err
		}
	}

	var b strings.Builder
	disableAll := BoolOr(cfg.DisableLegacySvcs, true)
	if len(cfg.ExtraServices) == 0 {
		if disableAll {
			b.WriteString("/ip service disable telnet,ftp,api,api-ssl\n")
			b.WriteString(`/ip service disable [find name="reverse-proxy"]` + "\n")
		}
	} else {
		for _, svc := range cfg.ExtraServices {
			name := strings.ToLower(strings.TrimSpace(svc.Name))
			if !isAllowedLegacyService(name) {
				return "", fmt.Errorf("不支持的额外服务名: %q", svc.Name)
			}
			if disableAll || !svc.Enabled {
				fmt.Fprintf(&b, "/ip service disable [find name=%q]\n", name)
				continue
			}
			port := strings.TrimSpace(svc.Port)
			if port != "" {
				if err := validatePort(name+"Port", port); err != nil {
					return "", err
				}
				fmt.Fprintf(&b, "/ip service set [find name=%q] disabled=no port=%s\n", name, port)
			} else {
				fmt.Fprintf(&b, "/ip service set [find name=%q] disabled=no\n", name)
			}
		}
	}
	fmt.Fprintf(&b, "/ip service set ssh port=%s\n", cfg.SSHPort)
	fmt.Fprintf(&b, "/ip service set www port=%s\n", cfg.WWWPort)
	fmt.Fprintf(&b, "/ip service set winbox port=%s\n", cfg.WinboxPort)
	if BoolOr(cfg.SSHStrongCrypto, true) {
		b.WriteString("/ip ssh set strong-crypto=yes\n")
	} else {
		b.WriteString("/ip ssh set strong-crypto=no\n")
	}
	return b.String(), nil
}

func buildL2AccessHardeningBlock(cfg SetupConfig) string {
	var b strings.Builder
	if BoolOr(cfg.MacServerLanOnly, true) {
		b.WriteString(`/tool mac-server set allowed-interface-list="LAN"` + "\n")
		b.WriteString(`/tool mac-server mac-winbox set allowed-interface-list="LAN"` + "\n")
	}
	if BoolOr(cfg.NeighborDiscoveryLanOnly, true) {
		b.WriteString(`/ip neighbor discovery-settings set discover-interface-list="LAN"` + "\n")
	}
	return b.String()
}

func defaultLegacyServicePort(name string) string {
	switch name {
	case "telnet":
		return "23"
	case "ftp":
		return "21"
	case "api":
		return "8728"
	case "api-ssl":
		return "8729"
	case "reverse-proxy":
		return "443"
	default:
		return ""
	}
}

type svcRuleSpec struct {
	name    string
	port    string
	lanOnly bool
}

func validateMgmtGuardConfig(cfg SetupConfig) (maxAttempts int, window, banDuration string, err error) {
	maxAttempts = cfg.MgmtGuardMaxAttempts
	if maxAttempts <= 0 {
		maxAttempts = 4
	}
	if maxAttempts < 2 || maxAttempts > 10 {
		return 0, "", "", fmt.Errorf("mgmtGuardMaxAttempts 必须在 2-10 之间: %d", maxAttempts)
	}
	window = strings.TrimSpace(cfg.MgmtGuardWindow)
	if window == "" {
		window = "1m"
	}
	banDuration = strings.TrimSpace(cfg.MgmtGuardBanDuration)
	if banDuration == "" {
		banDuration = "1h"
	}
	for _, item := range []struct{ name, val string }{
		{"mgmtGuardWindow", window},
		{"mgmtGuardBanDuration", banDuration},
	} {
		if strings.ContainsAny(item.val, " \t\n\r\"") {
			return 0, "", "", fmt.Errorf("无效的时间参数 %s: %q", item.name, item.val)
		}
	}
	return maxAttempts, window, banDuration, nil
}

func collectServiceRules(cfg SetupConfig) ([]svcRuleSpec, error) {
	for _, p := range []struct {
		name string
		val  string
	}{
		{"sshPort", cfg.SSHPort},
		{"wwwPort", cfg.WWWPort},
		{"winboxPort", cfg.WinboxPort},
	} {
		if err := validatePort(p.name, p.val); err != nil {
			return nil, err
		}
	}

	rules := []svcRuleSpec{
		{"ssh", strings.TrimSpace(cfg.SSHPort), BoolOr(cfg.SSHLanOnly, false)},
		{"www", strings.TrimSpace(cfg.WWWPort), BoolOr(cfg.WWWLanOnly, true)},
		{"winbox", strings.TrimSpace(cfg.WinboxPort), BoolOr(cfg.WinboxLanOnly, false)},
	}
	if !BoolOr(cfg.DisableLegacySvcs, true) {
		for _, svc := range cfg.ExtraServices {
			name := strings.ToLower(strings.TrimSpace(svc.Name))
			if !isAllowedLegacyService(name) {
				return nil, fmt.Errorf("不支持的额外服务名: %q", svc.Name)
			}
			if !svc.Enabled {
				continue
			}
			port := strings.TrimSpace(svc.Port)
			if port == "" {
				port = defaultLegacyServicePort(name)
			} else if err := validatePort(name+"Port", port); err != nil {
				return nil, err
			}
			if port != "" {
				rules = append(rules, svcRuleSpec{name, port, BoolOr(svc.LanOnly, true)})
			}
		}
	}
	return rules, nil
}

func effectiveMgmtDefaultMode(cfg SetupConfig) string {
	m := strings.ToLower(strings.TrimSpace(cfg.MgmtDefaultMode))
	if m == "" {
		return "whitelist"
	}
	return m
}

func validateMgmtModeSwitch(cfg SetupConfig, wl mgmtWhitelistSpec, publicRules []svcRuleSpec) (string, error) {
	mode := effectiveMgmtDefaultMode(cfg)
	switch mode {
	case "whitelist", "bruteforce", "hybrid":
	default:
		return "", fmt.Errorf("不支持的初始管理防护模式 %q（仅支持 whitelist / bruteforce / hybrid）", cfg.MgmtDefaultMode)
	}
	if !cfg.EnableMgmtModeSwitch {
		return mode, nil
	}
	if !BoolOr(cfg.EnableMgmtBruteForceGuard, true) {
		return "", fmt.Errorf("启用双规则预埋与变量热切换时，必须同时开启公网防爆破阶梯限频")
	}
	if len(publicRules) > 0 && !wl.hasEntries() {
		return "", fmt.Errorf("启用双规则预埋与变量热切换时，请填写至少一条公网来源白名单 (mgmtWhitelist)")
	}
	return mode, nil
}

func collectServiceRulesAndGuard(cfg SetupConfig) ([]svcRuleSpec, []string, mgmtWhitelistSpec, error) {
	rules, err := collectServiceRules(cfg)
	if err != nil {
		return nil, nil, mgmtWhitelistSpec{}, err
	}
	wl, err := parseMgmtWhitelist(cfg.MgmtWhitelist)
	if err != nil {
		return nil, nil, mgmtWhitelistSpec{}, err
	}

	var publicRules []svcRuleSpec
	for _, r := range rules {
		if !r.lanOnly {
			publicRules = append(publicRules, r)
		}
	}

	if _, err := validateMgmtModeSwitch(cfg, wl, publicRules); err != nil {
		return nil, nil, mgmtWhitelistSpec{}, err
	}

	// Whitelist mode (without dual-mode switch) drops non-whitelisted WAN sources at the end of input chain,
	// so whole-internet brute-force staging is unnecessary and skipped.
	if !cfg.EnableMgmtModeSwitch && (wl.hasEntries() || !BoolOr(cfg.EnableMgmtBruteForceGuard, true)) {
		return publicRules, nil, wl, nil
	}
	if _, _, _, err := validateMgmtGuardConfig(cfg); err != nil {
		return nil, nil, mgmtWhitelistSpec{}, err
	}

	var guardPorts []string
	seen := make(map[string]bool)
	for _, r := range publicRules {
		// Exclude HTTP/Web services because browsers open multiple concurrent TCP connections.
		if r.name == "www" || r.name == "reverse-proxy" {
			continue
		}
		if !seen[r.port] {
			seen[r.port] = true
			guardPorts = append(guardPorts, r.port)
		}
	}
	return publicRules, guardPorts, wl, nil
}

func buildBruteForceStageLines(cfg SetupConfig, guardPorts []string, extraArg string) ([]string, error) {
	if len(guardPorts) == 0 {
		return nil, nil
	}
	maxAttempts, window, banDuration, err := validateMgmtGuardConfig(cfg)
	if err != nil {
		return nil, err
	}
	portsCSV := strings.Join(guardPorts, ",")
	var lines []string
	lastStage := maxAttempts - 1
	lines = append(lines, fmt.Sprintf(
		`/ip firewall filter add action=add-src-to-address-list address-list=blacklist address-list-timeout=%s chain=input comment="mgmt bruteforce -> blacklist" connection-state=new dst-port=%s in-interface-list="WAN" log=yes log-prefix="blacklist: " protocol=tcp src-address-list=mgmt_stage%d%s`,
		banDuration, portsCSV, lastStage, extraArg,
	))
	for s := lastStage - 1; s >= 1; s-- {
		lines = append(lines, fmt.Sprintf(
			`/ip firewall filter add action=add-src-to-address-list address-list=mgmt_stage%d address-list-timeout=%s chain=input comment="mgmt bruteforce stage%d" connection-state=new dst-port=%s in-interface-list="WAN" protocol=tcp src-address-list=mgmt_stage%d%s`,
			s+1, window, s+1, portsCSV, s, extraArg,
		))
	}
	lines = append(lines, fmt.Sprintf(
		`/ip firewall filter add action=add-src-to-address-list address-list=mgmt_stage1 address-list-timeout=%s chain=input comment="mgmt bruteforce stage1" connection-state=new dst-port=%s in-interface-list="WAN" protocol=tcp%s`,
		window, portsCSV, extraArg,
	))
	return lines, nil
}

// rulePlacement selects where standalone snippets insert firewall rules.
type rulePlacement int

const (
	placeAppend     rulePlacement = iota // end of chain, for whole-block rebuilds
	placeFirst                           // before every other static rule
	placeBeforeTail                      // before this tool's own trailing rules, else end of chain
)

func snippetPlacement(placeBeforeZero bool) rulePlacement {
	if placeBeforeZero {
		return placeFirst
	}
	return placeBeforeTail
}

func appendWrappedInputRules(b *strings.Builder, placement rulePlacement, buildLines func(extra string) ([]string, error)) error {
	if placement != placeAppend {
		anchor := "dynamic=no"
		if placement == placeBeforeTail {
			anchor = `comment="drop other traffic"`
		}
		placed, err := buildLines(" place-before=($inFirst->0)")
		if err != nil {
			return err
		}
		fallback, err := buildLines("")
		if err != nil {
			return err
		}
		b.WriteString("{\n")
		fmt.Fprintf(b, "  :local inFirst [/ip firewall filter find chain=input %s]\n", anchor)
		b.WriteString("  :if ([:len $inFirst] > 0) do={\n")
		for _, ln := range placed {
			b.WriteString("    " + ln + "\n")
		}
		b.WriteString("  } else={\n")
		for _, ln := range fallback {
			b.WriteString("    " + ln + "\n")
		}
		b.WriteString("  }\n")
		b.WriteString("}\n")
		return nil
	}
	lines, err := buildLines("")
	if err != nil {
		return err
	}
	for _, ln := range lines {
		b.WriteString(ln + "\n")
	}
	return nil
}

func buildServicesFirewallRules(cfg SetupConfig, placement rulePlacement) (string, error) {
	publicRules, guardPorts, wl, err := collectServiceRulesAndGuard(cfg)
	if err != nil {
		return "", err
	}

	var b strings.Builder
	if cfg.EnableMgmtModeSwitch {
		if len(publicRules) == 0 {
			return "", nil
		}
		if wl.hasV4() {
			if err := appendAddressListEntries(&b, "/ip firewall address-list", "mgmt_whitelist", wl.v4Entries, ""); err != nil {
				return "", err
			}
		}
		mode := effectiveMgmtDefaultMode(cfg)
		wlDisabled := ""
		bfDisabled := ""
		if mode == "bruteforce" {
			wlDisabled = " disabled=yes"
		} else if mode == "whitelist" {
			bfDisabled = " disabled=yes"
		}

		guardEnabled := len(guardPorts) > 0
		err := appendWrappedInputRules(&b, placement, func(extra string) ([]string, error) {
			var lines []string
			if wl.hasV4() {
				for _, r := range publicRules {
					lines = append(lines, fmt.Sprintf(
						`/ip firewall filter add action=accept chain=input comment="allow %s port [whitelist]" dst-port=%s in-interface-list="WAN" protocol=tcp src-address-list=mgmt_whitelist%s%s`,
						r.name, r.port, wlDisabled, extra,
					))
				}
			}
			stageLines, err := buildBruteForceStageLines(cfg, guardPorts, bfDisabled+extra)
			if err != nil {
				return nil, err
			}
			lines = append(lines, stageLines...)
			for _, r := range publicRules {
				blacklistGuard := ""
				if guardEnabled && r.name != "www" && r.name != "reverse-proxy" {
					blacklistGuard = " src-address-list=!blacklist"
				}
				lines = append(lines, fmt.Sprintf(
					`/ip firewall filter add action=accept chain=input comment="allow %s port [bruteforce]" dst-port=%s in-interface-list="WAN" protocol=tcp%s%s%s`,
					r.name, r.port, blacklistGuard, bfDisabled, extra,
				))
			}
			return lines, nil
		})
		if err != nil {
			return "", err
		}
		return b.String(), nil
	}

	if wl.hasEntries() {
		if !wl.hasV4() || len(publicRules) == 0 {
			return "", nil
		}
		if err := appendAddressListEntries(&b, "/ip firewall address-list", "mgmt_whitelist", wl.v4Entries, ""); err != nil {
			return "", err
		}
		ruleLine := func(svcName, port, extra string) string {
			return fmt.Sprintf(`/ip firewall filter add action=accept chain=input comment="allow %s port" dst-port=%s in-interface-list="WAN" protocol=tcp src-address-list=mgmt_whitelist%s`,
				svcName, port, extra)
		}
		if err := appendWrappedInputRules(&b, placement, func(extra string) ([]string, error) {
			lines := make([]string, 0, len(publicRules))
			for _, r := range publicRules {
				lines = append(lines, ruleLine(r.name, r.port, extra))
			}
			return lines, nil
		}); err != nil {
			return "", err
		}
		return b.String(), nil
	}

	guardEnabled := len(guardPorts) > 0
	ruleLine := func(svcName, port, extra string) string {
		blacklistGuard := ""
		if guardEnabled && svcName != "www" && svcName != "reverse-proxy" {
			blacklistGuard = " src-address-list=!blacklist"
		}
		return fmt.Sprintf(`/ip firewall filter add action=accept chain=input comment="allow %s port" dst-port=%s in-interface-list="WAN" protocol=tcp%s%s`,
			svcName, port, blacklistGuard, extra)
	}

	if err := appendWrappedInputRules(&b, placement, func(extra string) ([]string, error) {
		lines, err := buildBruteForceStageLines(cfg, guardPorts, extra)
		if err != nil {
			return nil, err
		}
		for _, r := range publicRules {
			lines = append(lines, ruleLine(r.name, r.port, extra))
		}
		return lines, nil
	}); err != nil {
		return "", err
	}
	return b.String(), nil
}

func buildEmailBlock(cfg SetupConfig) (string, error) {
	if cfg.EmailPort != "" {
		if err := validatePort("emailPort", cfg.EmailPort); err != nil {
			return "", err
		}
	}
	if cfg.EmailTLS != "" && cfg.EmailTLS != "starttls" && cfg.EmailTLS != "yes" && cfg.EmailTLS != "no" {
		return "", fmt.Errorf("emailTLS 仅支持留空、starttls、yes 或 no: %q", cfg.EmailTLS)
	}

	qEmailFrom, err := QuoteROS(effectiveEmailFrom(cfg))
	if err != nil {
		return "", err
	}
	qEmailUser, err := QuoteROS(cfg.EmailUser)
	if err != nil {
		return "", err
	}
	qEmailPass, err := QuoteROS(cfg.EmailPassword)
	if err != nil {
		return "", err
	}
	qEmailHost, err := QuoteROS(cfg.EmailHost)
	if err != nil {
		return "", err
	}

	var parts []string
	parts = append(parts,
		"from="+qEmailFrom,
		"user="+qEmailUser,
		"password="+qEmailPass,
		"server="+qEmailHost,
	)
	if cfg.EmailPort != "" {
		parts = append(parts, "port="+cfg.EmailPort)
	}
	if cfg.EmailTLS != "" {
		parts = append(parts, "tls="+cfg.EmailTLS)
	}
	return "/tool e-mail set " + strings.Join(parts, " ") + "\n", nil
}

type securityFirewallOpts struct {
	includeUPnP        bool
	includeIPv6Sync    bool
	includeL2Hardening bool
	// cleanupDisabled removes rules left by an earlier run when the firewall or FastTrack is now switched off.
	cleanupDisabled bool
}

func buildCloudDDNSBlock() string {
	return "/ip cloud set ddns-enabled=yes ddns-update-interval=2m update-time=yes\n"
}

func buildSecurityAndFirewallBlock(cfg SetupConfig, opts securityFirewallOpts) (string, error) {
	enableFW := BoolOr(cfg.EnableFirewall, true)
	enableFT := BoolOr(cfg.EnableFastTrack, true)
	enableSvcs := BoolOr(cfg.EnableServices, true)

	var b strings.Builder

	// 1. Always clean existing managed firewall rules & address lists first so full setup
	// and standalone snippet share one idempotent whole-block path.
	if enableFW || opts.cleanupDisabled {
		b.WriteString(`/ip firewall address-list remove [find list=mgmt_whitelist dynamic=no]` + "\n")
		b.WriteString(`/ip firewall filter remove [find chain=input comment~"^(established related|drop invalid|drop blacklist|reject upnp|allow lan traffic|allow icmp|mgmt bruteforce|allow (ssh|www|winbox|telnet|ftp|api|api-ssl|reverse-proxy) port|drop other traffic)"]` + "\n")
		b.WriteString(`/system script remove [find name="mgmt-mode"]` + "\n")
	} else if enableSvcs {
		b.WriteString(`/ip firewall address-list remove [find list=mgmt_whitelist dynamic=no]` + "\n")
		b.WriteString(`/ip firewall filter remove [find chain=input comment~"^(mgmt bruteforce|allow (ssh|www|winbox|telnet|ftp|api|api-ssl|reverse-proxy) port)"]` + "\n")
		b.WriteString(`/system script remove [find name="mgmt-mode"]` + "\n")
	}
	if enableFW || enableFT || opts.cleanupDisabled {
		b.WriteString(`/ip firewall filter remove [find chain=forward comment~"^defconf: (fasttrack|accept established,related,untracked|drop invalid|drop all from WAN not DSTNATed)"]` + "\n")
	}

	// 2. Sync UPnP & upnplist before input chain references !upnplist.
	if opts.includeUPnP {
		if cfg.EnableUPnP {
			upnpBlock, err := buildUPnPBlock(cfg, true)
			if err != nil {
				return "", err
			}
			b.WriteString(upnpBlock)
		} else {
			b.WriteString("/ip upnp set enabled=no\n")
			b.WriteString("/ip upnp interfaces remove [find]\n")
			b.WriteString(`/ip firewall address-list remove [find list=upnplist dynamic=no]` + "\n")
		}
	}

	// 3. IPv4 input chain (accepts LAN traffic first, then WAN service rules & drop tail).
	if enableFW {
		b.WriteString(`/ip firewall filter add action=accept chain=input comment="established related" connection-state=established,related` + "\n")
		b.WriteString(`/ip firewall filter add action=drop chain=input comment="drop invalid" connection-state=invalid` + "\n")
		b.WriteString(`/ip firewall filter add action=drop chain=input comment="drop blacklist" src-address-list=blacklist` + "\n")
		if BoolOr(cfg.EnableUPnPDrop, true) {
			b.WriteString(`/ip firewall filter add action=reject chain=input comment="reject upnp" dst-port=2828 in-interface-list="LAN" protocol=tcp reject-with=icmp-network-unreachable src-address-list=!upnplist` + "\n")
			b.WriteString(`/ip firewall filter add action=reject chain=input comment="reject upnp" dst-port=1900 in-interface-list="LAN" protocol=udp src-address-list=!upnplist` + "\n")
		}
		b.WriteString(`/ip firewall filter add action=accept chain=input comment="allow lan traffic" in-interface-list="LAN"` + "\n")
		b.WriteString(`/ip firewall filter add action=accept chain=input comment="allow icmp" limit=5,10:packet protocol=icmp` + "\n")

		if enableSvcs {
			svcRules, err := buildServicesFirewallRules(cfg, placeAppend)
			if err != nil {
				return "", err
			}
			b.WriteString(svcRules)
		}
		b.WriteString(`/ip firewall filter add action=drop chain=input comment="drop other traffic"` + "\n")
	}

	// 4. IPv4 forward chain: FastTrack precedes forward drop guards.
	if enableFT {
		b.WriteString(buildIPv4FastTrackBlock(placeAppend, false))
	}
	if enableFW {
		fwdGuard, err := buildIPv4ForwardGuardBlock(cfg, false)
		if err != nil {
			return "", err
		}
		b.WriteString(fwdGuard)
	}

	// 5. Apply /ip service ports & L2 hardening after firewall accept rules are in place.
	if enableSvcs {
		svcBlock, err := buildServicesConfigBlock(cfg)
		if err != nil {
			return "", err
		}
		b.WriteString(svcBlock)
		if opts.includeL2Hardening {
			b.WriteString(buildL2AccessHardeningBlock(cfg))
		}
	}

	// 6. Optionally sync IPv6 firewall filter chain in the unified snippet.
	if opts.includeIPv6Sync && cfg.EnableIPv6 {
		if BoolOr(cfg.IPv6EnableFirewall, true) {
			includeFT6 := enableFT && rosVersionAtLeast(cfg.TargetROSVersion, ROSVersion718)
			v6FW, err := buildIPv6FirewallFilterBlock(cfg, includeFT6, true)
			if err != nil {
				return "", err
			}
			b.WriteString(v6FW)
		} else {
			b.WriteString(buildIPv6FirewallCleanupBlock())
		}
	}

	// 7. Install RouterOS mgmt-mode hot-switch script when dual-mode switch is enabled.
	if enableFW && enableSvcs && cfg.EnableMgmtModeSwitch {
		publicRules, _, _, err := collectServiceRulesAndGuard(cfg)
		if err != nil {
			return "", err
		}
		if len(publicRules) > 0 {
			includeIPv6Switch := cfg.EnableIPv6 && BoolOr(cfg.IPv6EnableFirewall, true) && BoolOr(cfg.IPv6DropNonLAN, true)
			modeScript, err := buildMgmtModeSwitchScriptBlock(cfg, includeIPv6Switch, false)
			if err != nil {
				return "", err
			}
			b.WriteString(modeScript)
		}
	}

	return b.String(), nil
}

func buildIPv4ForwardGuardBlock(cfg SetupConfig, cleanupExisting bool) (string, error) {
	var b strings.Builder
	if cleanupExisting {
		b.WriteString(`/ip firewall filter remove [find chain=forward comment~"^defconf: drop (invalid|all from WAN not DSTNATed)"]` + "\n")
	}
	b.WriteString(`/ip firewall filter add action=drop chain=forward comment="defconf: drop invalid" connection-state=invalid` + "\n")
	b.WriteString(`/ip firewall filter add action=drop chain=forward comment="defconf: drop all from WAN not DSTNATed" connection-nat-state=!dstnat connection-state=new in-interface-list="WAN"` + "\n")
	return b.String(), nil
}

func buildIPv4FastTrackBlock(placement rulePlacement, cleanupExisting bool) string {
	var b strings.Builder
	if cleanupExisting {
		b.WriteString(`/ip firewall filter remove [find chain=forward comment~"^defconf: (fasttrack|accept established,related,untracked)\$"]` + "\n")
	}
	if placement != placeAppend {
		anchor := "dynamic=no"
		if placement == placeBeforeTail {
			anchor = `comment~"^defconf: drop "`
		}
		b.WriteString("{\n")
		fmt.Fprintf(&b, "  :local ftFirst [/ip firewall filter find chain=forward %s]\n", anchor)
		b.WriteString("  :if ([:len $ftFirst] > 0) do={\n")
		b.WriteString(`    /ip firewall filter add action=fasttrack-connection chain=forward comment="defconf: fasttrack" connection-state=established,related place-before=($ftFirst->0)` + "\n")
		b.WriteString(`    /ip firewall filter add action=accept chain=forward comment="defconf: accept established,related,untracked" connection-state=established,related,untracked place-before=($ftFirst->0)` + "\n")
		b.WriteString("  } else={\n")
		b.WriteString(`    /ip firewall filter add action=fasttrack-connection chain=forward comment="defconf: fasttrack" connection-state=established,related` + "\n")
		b.WriteString(`    /ip firewall filter add action=accept chain=forward comment="defconf: accept established,related,untracked" connection-state=established,related,untracked` + "\n")
		b.WriteString("  }\n")
		b.WriteString("}\n")
		return b.String()
	}

	b.WriteString(`/ip firewall filter add action=fasttrack-connection chain=forward comment="defconf: fasttrack" connection-state=established,related` + "\n")
	b.WriteString(`/ip firewall filter add action=accept chain=forward comment="defconf: accept established,related,untracked" connection-state=established,related,untracked` + "\n")
	return b.String()
}

func buildIPv6FastTrackBlock(placement rulePlacement, cleanupExisting bool) string {
	var b strings.Builder
	if cleanupExisting {
		b.WriteString(`/ipv6 firewall filter remove [find chain=forward comment="defconf: fasttrack6"]` + "\n")
	}
	if placement != placeAppend {
		anchor := "dynamic=no"
		if placement == placeBeforeTail {
			anchor = `comment="defconf: accept established,related,untracked"`
		}
		b.WriteString("{\n")
		fmt.Fprintf(&b, "  :local ft6First [/ipv6 firewall filter find chain=forward %s]\n", anchor)
		b.WriteString("  :if ([:len $ft6First] > 0) do={\n")
		b.WriteString(`    /ipv6 firewall filter add action=fasttrack-connection chain=forward comment="defconf: fasttrack6" connection-state=established,related place-before=($ft6First->0)` + "\n")
		b.WriteString("  } else={\n")
		b.WriteString(`    /ipv6 firewall filter add action=fasttrack-connection chain=forward comment="defconf: fasttrack6" connection-state=established,related` + "\n")
		b.WriteString("  }\n")
		b.WriteString("}\n")
		return b.String()
	}

	b.WriteString(`/ipv6 firewall filter add action=fasttrack-connection chain=forward comment="defconf: fasttrack6" connection-state=established,related` + "\n")
	return b.String()
}

func buildIPv6FirewallCleanupBlock() string {
	var b strings.Builder
	b.WriteString(`/ipv6 firewall address-list remove [find list=bad_ipv6 dynamic=no]` + "\n")
	b.WriteString(`/ipv6 firewall address-list remove [find list=mgmt_whitelist dynamic=no]` + "\n")
	b.WriteString(`/ipv6 firewall filter remove [find comment~"^defconf:"]` + "\n")
	b.WriteString(`/ipv6 firewall filter remove [find chain=input comment~"^allow (ssh|www|winbox|telnet|ftp|api|api-ssl|reverse-proxy) port"]` + "\n")
	return b.String()
}

func buildIPv6FirewallFilterBlock(cfg SetupConfig, includeFastTrack6, cleanupExisting bool) (string, error) {
	var b strings.Builder
	if cleanupExisting {
		b.WriteString(buildIPv6FirewallCleanupBlock())
	}
	for _, item := range badIPv6Entries {
		fmt.Fprintf(&b, `/ipv6 firewall address-list add address=%s comment=%q list=bad_ipv6`+"\n", item.address, item.comment)
	}

	// input chain
	b.WriteString(`/ipv6 firewall filter add action=accept chain=input comment="defconf: accept established,related,untracked" connection-state=established,related,untracked` + "\n")
	b.WriteString(`/ipv6 firewall filter add action=drop chain=input comment="defconf: drop invalid" connection-state=invalid` + "\n")
	b.WriteString(`/ipv6 firewall filter add action=accept chain=input comment="defconf: accept ICMPv6" protocol=icmpv6` + "\n")
	b.WriteString(`/ipv6 firewall filter add action=accept chain=input comment="defconf: accept DHCPv6-Client prefix delegation." dst-port=546 protocol=udp src-address=fe80::/16` + "\n")
	if BoolOr(cfg.IPv6DropNonLAN, true) && BoolOr(cfg.EnableServices, true) {
		publicRules, _, wl, err := collectServiceRulesAndGuard(cfg)
		if err != nil {
			return "", err
		}
		if cfg.EnableMgmtModeSwitch {
			if len(publicRules) > 0 {
				mode := effectiveMgmtDefaultMode(cfg)
				wlDisabled := ""
				bfDisabled := ""
				if mode == "bruteforce" {
					wlDisabled = " disabled=yes"
				} else if mode == "whitelist" {
					bfDisabled = " disabled=yes"
				}
				if wl.hasV6() {
					if err := appendAddressListEntries(&b, "/ipv6 firewall address-list", "mgmt_whitelist", wl.v6Entries, ""); err != nil {
						return "", err
					}
					for _, r := range publicRules {
						fmt.Fprintf(&b, `/ipv6 firewall filter add action=accept chain=input comment="allow %s port [whitelist]" dst-port=%s in-interface-list=!"LAN" protocol=tcp src-address-list=mgmt_whitelist%s`+"\n",
							r.name, r.port, wlDisabled)
					}
				}
				for _, r := range publicRules {
					fmt.Fprintf(&b, `/ipv6 firewall filter add action=accept chain=input comment="allow %s port [bruteforce]" dst-port=%s in-interface-list=!"LAN" protocol=tcp%s`+"\n",
						r.name, r.port, bfDisabled)
				}
			}
		} else if wl.hasEntries() {
			if wl.hasV6() && len(publicRules) > 0 {
				if err := appendAddressListEntries(&b, "/ipv6 firewall address-list", "mgmt_whitelist", wl.v6Entries, ""); err != nil {
					return "", err
				}
				for _, r := range publicRules {
					fmt.Fprintf(&b, `/ipv6 firewall filter add action=accept chain=input comment="allow %s port" dst-port=%s in-interface-list=!"LAN" protocol=tcp src-address-list=mgmt_whitelist`+"\n",
						r.name, r.port)
				}
			}
		} else {
			for _, r := range publicRules {
				fmt.Fprintf(&b, `/ipv6 firewall filter add action=accept chain=input comment="allow %s port" dst-port=%s protocol=tcp`+"\n",
					r.name, r.port)
			}
		}
	}
	if BoolOr(cfg.IPv6DropNonLAN, true) {
		b.WriteString(`/ipv6 firewall filter add action=drop chain=input comment="defconf: drop everything else not coming from LAN" in-interface-list=!"LAN"` + "\n")
	}

	// forward chain
	if includeFastTrack6 {
		b.WriteString(`/ipv6 firewall filter add action=fasttrack-connection chain=forward comment="defconf: fasttrack6" connection-state=established,related` + "\n")
	}
	b.WriteString(`/ipv6 firewall filter add action=accept chain=forward comment="defconf: accept established,related,untracked" connection-state=established,related,untracked` + "\n")
	b.WriteString(`/ipv6 firewall filter add action=drop chain=forward comment="defconf: drop invalid" connection-state=invalid` + "\n")
	b.WriteString(`/ipv6 firewall filter add action=drop chain=forward comment="defconf: drop packets with bad src ipv6" src-address-list=bad_ipv6` + "\n")
	b.WriteString(`/ipv6 firewall filter add action=drop chain=forward comment="defconf: drop packets with bad dst ipv6" dst-address-list=bad_ipv6` + "\n")
	b.WriteString(`/ipv6 firewall filter add action=drop chain=forward comment="defconf: rfc4890 drop hop-limit=1" hop-limit=equal:1 protocol=icmpv6` + "\n")
	b.WriteString(`/ipv6 firewall filter add action=accept chain=forward comment="defconf: accept ICMPv6" protocol=icmpv6` + "\n")
	if BoolOr(cfg.IPv6DropNonLAN, true) {
		b.WriteString(`/ipv6 firewall filter add action=drop chain=forward comment="defconf: drop everything else not coming from LAN" in-interface-list=!"LAN"` + "\n")
	}
	return b.String(), nil
}

func buildIPv6Block(cfg SetupConfig, includeFastTrack6, idempotent bool) (string, error) {
	if cfg.IPv6PrefixLength < 48 || cfg.IPv6PrefixLength > 64 {
		return "", fmt.Errorf("ipv6PrefixLength 建议在 48-64 之间（常见 64）: %d", cfg.IPv6PrefixLength)
	}
	mtu := effectiveIPv6NDMTU(cfg)
	if mtu != 0 && (mtu < 1280 || mtu > 1500) {
		return "", fmt.Errorf("ipv6NDMTU 必须是 1280-1500 之间（或 0 表示自动）: %d", mtu)
	}

	qBrName, err := QuoteROS(cfg.BrName)
	if err != nil {
		return "", err
	}
	qPoolName, err := QuoteROS(cfg.IPv6PoolName)
	if err != nil {
		return "", err
	}
	qV6Iface, err := QuoteROS(effectiveIPv6Interface(cfg))
	if err != nil {
		return "", err
	}

	var b strings.Builder
	b.WriteString("/ipv6 settings set disable-ipv6=no forward=yes\n")

	if idempotent {
		fmt.Fprintf(&b, `{
  :local c [/ipv6 dhcp-client find comment="dhcpv6Client"]
  :if ([:len $c] = 0) do={
    /ipv6 dhcp-client add add-default-route=yes comment="dhcpv6Client" dhcp-options="" interface=%s pool-name=%s pool-prefix-length=%d request=prefix use-peer-dns=no
  } else={
    /ipv6 dhcp-client set ($c->0) add-default-route=yes dhcp-options="" interface=%s pool-name=%s pool-prefix-length=%d request=prefix use-peer-dns=no
    :if ([:len $c] > 1) do={ :for i from=1 to=([:len $c] - 1) do={ /ipv6 dhcp-client remove ($c->$i) } }
  }
}
`, qV6Iface, qPoolName, cfg.IPv6PrefixLength, qV6Iface, qPoolName, cfg.IPv6PrefixLength)
		fmt.Fprintf(&b, `{
  :local a [/ipv6 address find comment="v6"]
  :if ([:len $a] = 0) do={
    /ipv6 address add address=::1 comment="v6" from-pool=%s interface=%s advertise=yes no-dad=yes
  } else={
    /ipv6 address set ($a->0) address=::1 from-pool=%s interface=%s advertise=yes no-dad=yes
    :if ([:len $a] > 1) do={ :for i from=1 to=([:len $a] - 1) do={ /ipv6 address remove ($a->$i) } }
  }
}
`, qPoolName, qBrName, qPoolName, qBrName)
	} else {
		fmt.Fprintf(&b, `/ipv6 dhcp-client add add-default-route=yes comment="dhcpv6Client" dhcp-options="" interface=%s pool-name=%s pool-prefix-length=%d request=prefix use-peer-dns=no`+"\n",
			qV6Iface, qPoolName, cfg.IPv6PrefixLength)
		fmt.Fprintf(&b, `/ipv6 address add address=::1 comment="v6" from-pool=%s interface=%s advertise=yes no-dad=yes`+"\n",
			qPoolName, qBrName)
	}

	advDNS := "yes"
	if !BoolOr(cfg.IPv6NDAdvertiseDNS, true) {
		advDNS = "no"
	}
	if mtu > 0 {
		fmt.Fprintf(&b, "/ipv6 nd set [ find default=yes ] interface=%s advertise-dns=%s mtu=%d\n", qBrName, advDNS, mtu)
	} else if idempotent {
		fmt.Fprintf(&b, "/ipv6 nd set [ find default=yes ] interface=%s advertise-dns=%s mtu=unspecified\n", qBrName, advDNS)
	} else {
		fmt.Fprintf(&b, "/ipv6 nd set [ find default=yes ] interface=%s advertise-dns=%s\n", qBrName, advDNS)
	}
	if idempotent {
		b.WriteString(`/ipv6 firewall mangle remove [find chain=forward comment="pppoe clamp-to-pmtu"]` + "\n")
	}
	if cfg.WanMode == WanModePPPoE {
		b.WriteString(`/ipv6 firewall mangle add action=change-mss chain=forward comment="pppoe clamp-to-pmtu" new-mss=clamp-to-pmtu out-interface-list="WAN" protocol=tcp tcp-flags=syn tcp-mss=1433-65535` + "\n")
	}

	if BoolOr(cfg.IPv6EnableFirewall, true) {
		v6FW, err := buildIPv6FirewallFilterBlock(cfg, includeFastTrack6, true)
		if err != nil {
			return "", err
		}
		b.WriteString(v6FW)
	} else if idempotent {
		b.WriteString(buildIPv6FirewallCleanupBlock())
	}

	return b.String(), nil
}

// defaultAdminUser is the account RouterOS ships with; names are case-sensitive, so "Admin" is a different user.
const defaultAdminUser = "admin"

func buildAdminBlock(cfg SetupConfig, idempotent bool) (string, error) {
	qAdminUser, err := QuoteROS(cfg.AdminUser)
	if err != nil {
		return "", err
	}
	qAdminPass, err := QuoteROS(cfg.AdminUserPassword)
	if err != nil {
		return "", err
	}

	var b strings.Builder
	if idempotent {
		fmt.Fprintf(&b, `{
  :local u [/user find name=%s]
  :if ([:len $u] = 0) do={
    /user add name=%s password=%s group=full
  } else={
    /user set ($u->0) password=%s group=full disabled=no
  }
}
`, qAdminUser, qAdminUser, qAdminPass, qAdminPass)
		if BoolOr(cfg.DisableDefaultAdmin, true) && cfg.AdminUser != defaultAdminUser {
			b.WriteString(`/user disable [find name="admin"]` + "\n")
		}
		return b.String(), nil
	}

	fmt.Fprintf(&b, "/user add name=%s password=%s group=full\n", qAdminUser, qAdminPass)
	if BoolOr(cfg.DisableDefaultAdmin, true) {
		b.WriteString("/user disable admin\n")
	}
	return b.String(), nil
}
