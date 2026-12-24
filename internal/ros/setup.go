package ros

import (
	"encoding/binary"
	"fmt"
	"net/netip"
	"strconv"
	"strings"
)

const defaultConfigTemplate = `# ros-setup config file
# Lines beginning with # are ignored.

# --- 全局 · 目标版本与部署安全 ---
targetROSVersion=7.25
startupDelaySec=10
selfDeleteScript=true
scriptFilename=setup.rsc

# --- 基础 · 内网与 DHCP ---
subnet=10.1.0.0/24
# routerIP=
# dhcpGateway=
# dhcpDNS=
dnsServer=223.5.5.5,119.29.29.29
dnsCacheSize=10M
brName=br-lan
poolName=dhcpPool1
# dhcpPoolStart=
# dhcpPoolEnd=
leaseTime=1d
wanPort=1

# --- 基础 · 时区与 NTP 对时 ---
enableTimeNTP=true
timeZone=Asia/Shanghai
enableNTP=true
ntpServers=time.apple.com,time.windows.com

# --- 基础 · 外网接入 (pppoe | dhcp) ---
wanMode=pppoe
pppoeName=pppoe-out1
pppoeUser=
# pppoePassword=
enableModemAccess=false
# modemInterfaceIP=192.168.1.2/24

# --- 基础 · 管理员账号 ---
adminUser=userxx1
# adminUserPassword=
disableDefaultAdmin=true

# --- 高级 · 常见服务端口 ---
enableServices=true
sshPort=20000
wwwPort=8000
winboxPort=8291
sshLanOnly=false
wwwLanOnly=true
winboxLanOnly=false
disableLegacySvcs=true
macServerLanOnly=true
neighborDiscoveryLanOnly=true
enableMgmtBruteForceGuard=true
mgmtGuardMaxAttempts=4
mgmtGuardWindow=1m
mgmtGuardBanDuration=1h
# mgmtWhitelist=1.2.3.4/32|office,ddns.example.com|jump

# --- 高级 · SSH 公钥与参数 (可选) ---
enableSSHConfig=false
# sshPublicKey=
# sshKeyComment=
sshHostKeyType=rsa
sshStrongCrypto=true
# sshKnownHostsValidation=false

# --- 高级 · 基础防火墙与 DDNS ---
enableFirewall=true
lanListName=lan
enableDDNS=true
enableUPnPDrop=true

# --- 高级 · UPnP 开关与白名单 (可选) ---
enableUPnP=false
upnpAllowDisableExt=true
# upnpWhitelist=10.1.1.29|qbittorrent,10.1.1.164|plex

# --- 高级 · 日志降噪与连接跟踪 (默认开启) ---
enableLogFilter=true
logFilterTopics=info,!fetch
enableConntrackTuning=true
conntrackUDPTimeout=10s

# --- 高级 · FastTrack ---
enableFastTrack=true

# --- 高级 · IPv6 (DHCPv6 PD + SLAAC + 防火墙) ---
enableIPv6=false
ipv6PoolName=v6Pool
ipv6PrefixLength=64
# ipv6Interface=
# ipv6NDMTU=1492
ipv6NDAdvertiseDNS=true
ipv6EnableFirewall=true
ipv6DropNonLAN=true

# --- 高级 · Email 通知 (可选) ---
emailHost=smtp.163.com
# emailPort=
# emailTLS=
# emailUser=
# emailFrom=
# emailPassword=

# --- 高级 · 自动备份 (可选) ---
enableBackup=false
# backupEmailTo=
backupPrefix=ROS-Backup-
backupInterval=3d
backupEncrypt=false
# backupPassword=
backupIncludeRSC=true

# --- 高级 · Cloudflare DDNS (可选) ---
enableCFDDNS=false
# cfDdnsZoneId=
# cfDdnsToken=
# cfDdnsDomain=
cfDdnsRecordV4=true
cfDdnsRecordV6=true
# cfDdnsEmailTo=
cfDdnsTitle=[RouterOS]
cfDdnsTTL=300
cfDdnsProxied=false
# cfDdnsV4Interface=
# cfDdnsV6Interface=
cfDdnsV4CacheList=pub_ip_cf
cfDdnsV6CacheList=pub_ipv6_cf
cfDdnsSyncPubIP=true
cfDdnsV4PubList=pub_ip
cfDdnsFastInterval=2m
cfDdnsSyncInterval=1d
cfDdnsPppOnUp=true

# --- 高级 · 跨网段旁路路由与静态路由 (可选) ---
enableLanRoutes=false
lanRouteOptionName=opt121-lan-routes
# lanRoutes=10.2.0.0/16|10.1.1.70|tailscale subnet|true|true|true
# staticRoutes=172.16.0.0/12|10.1.1.2|main|1|ping|lab
`

// BoolPtr returns a pointer to v.
func BoolPtr(v bool) *bool {
	return &v
}

// BoolOr dereferences p or returns fallback when p is nil.
func BoolOr(p *bool, fallback bool) bool {
	if p == nil {
		return fallback
	}
	return *p
}

// ConfigTemplate returns the ros-setup configuration template.
func ConfigTemplate() string {
	return defaultConfigTemplate
}

// QuoteROS quotes a string literal for RouterOS scripts, matching rosQuote in ros-setup.sh.
func QuoteROS(value string) (string, error) {
	if strings.ContainsAny(value, "\n\r") {
		return "", fmt.Errorf("RouterOS value contains unsupported newline")
	}
	replacer := strings.NewReplacer(
		`\`, `\\`,
		`"`, `\"`,
		`$`, `\$`,
	)
	return `"` + replacer.Replace(value) + `"`, nil
}

// CalculateNetwork computes HostMin, HostMax, Gateway, and DHCPRange from an IPv4 CIDR without ipcalc.
func CalculateNetwork(subnet string) (NetworkCalc, error) {
	subnet = strings.TrimSpace(subnet)
	pfx, err := netip.ParsePrefix(subnet)
	if err != nil || !pfx.Addr().Is4() {
		return NetworkCalc{}, fmt.Errorf("无效的 IPv4 网段格式 %q，请使用 a.b.c.d/e", subnet)
	}
	masked := pfx.Masked()
	ones := masked.Bits()
	if ones < 0 || ones > 32 {
		return NetworkCalc{}, fmt.Errorf("无效的子网掩码长度: %d", ones)
	}

	b4 := masked.Addr().As4()
	netInt := binary.BigEndian.Uint32(b4[:])
	var maskInt uint32
	if ones > 0 {
		maskInt = ^uint32(0) << (32 - ones)
	}
	bcastInt := netInt | ^maskInt

	if ones >= 31 {
		return NetworkCalc{}, fmt.Errorf("子网 %s 可用主机地址不足，无法划分网关和 DHCP 地址池", subnet)
	}

	hostMinInt := netInt + 1
	hostMaxInt := bcastInt - 1
	dhcpStartInt := hostMinInt + 1
	if dhcpStartInt > hostMaxInt {
		return NetworkCalc{}, fmt.Errorf("子网 %s 可用主机地址不足，无法划分 DHCP 地址池", subnet)
	}

	hostMin := uint32ToIPv4(hostMinInt)
	hostMax := uint32ToIPv4(hostMaxInt)
	dhcpStart := uint32ToIPv4(dhcpStartInt)
	netStr := masked.Addr().String()

	return NetworkCalc{
		Subnet:        subnet,
		HostMin:       hostMin,
		HostMax:       hostMax,
		NetmaskPrefix: ones,
		AdminIP:       fmt.Sprintf("%s/%d", hostMin, ones),
		Gateway:       hostMin,
		DHCPNetwork:   fmt.Sprintf("%s/%d", netStr, ones),
		DHCPRange:     fmt.Sprintf("%s-%s", dhcpStart, hostMax),
	}, nil
}

func uint32ToIPv4(v uint32) string {
	var b [4]byte
	binary.BigEndian.PutUint32(b[:], v)
	return netip.AddrFrom4(b).String()
}

// WithSetupDefaults fills empty SetupConfig fields with ros-setup defaults while preserving explicit settings.
func WithSetupDefaults(cfg SetupConfig) SetupConfig {
	def := func(val, fallback string) string {
		if strings.TrimSpace(val) == "" {
			return fallback
		}
		return strings.TrimSpace(val)
	}

	cfg.TargetROSVersion = normalizeTargetROSVersion(cfg.TargetROSVersion)
	if cfg.StartupDelaySec == nil {
		cfg.StartupDelaySec = IntPtr(10)
	}
	if cfg.SelfDeleteScript == nil {
		cfg.SelfDeleteScript = BoolPtr(true)
	}
	cfg.ScriptFilename = def(cfg.ScriptFilename, "setup.rsc")

	cfg.Subnet = def(cfg.Subnet, "10.1.0.0/24")
	cfg.RouterIP = strings.TrimSpace(cfg.RouterIP)
	cfg.DHCPGateway = strings.TrimSpace(cfg.DHCPGateway)
	cfg.DHCPDNS = strings.TrimSpace(cfg.DHCPDNS)
	cfg.DNSServer = def(cfg.DNSServer, "223.5.5.5,119.29.29.29")
	cfg.DNSCacheSize = def(cfg.DNSCacheSize, "10M")
	cfg.BrName = def(cfg.BrName, "br-lan")
	cfg.PoolName = def(cfg.PoolName, "dhcpPool1")
	cfg.DHCPPoolStart = strings.TrimSpace(cfg.DHCPPoolStart)
	cfg.DHCPPoolEnd = strings.TrimSpace(cfg.DHCPPoolEnd)
	cfg.LeaseTime = def(cfg.LeaseTime, "1d")
	if cfg.WanPort <= 0 {
		cfg.WanPort = 1
	}

	if cfg.EnableTimeNTP == nil {
		cfg.EnableTimeNTP = BoolPtr(true)
	}
	cfg.TimeZone = def(cfg.TimeZone, "Asia/Shanghai")
	if cfg.EnableNTP == nil {
		cfg.EnableNTP = BoolPtr(true)
	}
	cfg.NTPServers = def(cfg.NTPServers, "time.apple.com,time.windows.com")

	cfg.WanMode = strings.ToLower(def(cfg.WanMode, WanModePPPoE))
	cfg.WanEthName = strings.TrimSpace(cfg.WanEthName)
	cfg.PPPoEUser = strings.TrimSpace(cfg.PPPoEUser)
	cfg.PPPoEName = def(cfg.PPPoEName, "pppoe-out1")
	cfg.ModemInterfaceIP = def(cfg.ModemInterfaceIP, "192.168.1.2/24")

	cfg.AdminUser = def(cfg.AdminUser, "userxx1")
	if cfg.DisableDefaultAdmin == nil {
		cfg.DisableDefaultAdmin = BoolPtr(true)
	}

	if cfg.EnableServices == nil {
		cfg.EnableServices = BoolPtr(true)
	}
	cfg.SSHPort = def(cfg.SSHPort, "20000")
	cfg.WWWPort = def(cfg.WWWPort, "8000")
	cfg.WinboxPort = def(cfg.WinboxPort, "8291")
	if cfg.SSHLanOnly == nil {
		cfg.SSHLanOnly = BoolPtr(false)
	}
	if cfg.WWWLanOnly == nil {
		cfg.WWWLanOnly = BoolPtr(true)
	}
	if cfg.WinboxLanOnly == nil {
		cfg.WinboxLanOnly = BoolPtr(false)
	}
	if cfg.DisableLegacySvcs == nil {
		cfg.DisableLegacySvcs = BoolPtr(true)
	}
	if cfg.MacServerLanOnly == nil {
		cfg.MacServerLanOnly = BoolPtr(true)
	}
	if cfg.NeighborDiscoveryLanOnly == nil {
		cfg.NeighborDiscoveryLanOnly = BoolPtr(true)
	}
	if cfg.EnableMgmtBruteForceGuard == nil {
		cfg.EnableMgmtBruteForceGuard = BoolPtr(true)
	}
	if cfg.MgmtGuardMaxAttempts <= 0 {
		cfg.MgmtGuardMaxAttempts = 4
	}
	cfg.MgmtGuardWindow = def(cfg.MgmtGuardWindow, "1m")
	cfg.MgmtGuardBanDuration = def(cfg.MgmtGuardBanDuration, "1h")

	cfg.SSHPublicKey = strings.TrimSpace(cfg.SSHPublicKey)
	cfg.SSHKeyComment = strings.TrimSpace(cfg.SSHKeyComment)
	cfg.SSHHostKeyType = strings.TrimSpace(cfg.SSHHostKeyType)
	if cfg.SSHStrongCrypto == nil {
		cfg.SSHStrongCrypto = BoolPtr(true)
	}

	if cfg.EnableFirewall == nil {
		cfg.EnableFirewall = BoolPtr(true)
	}
	cfg.LanListName = def(cfg.LanListName, "lan")
	if cfg.EnableDDNS == nil {
		cfg.EnableDDNS = BoolPtr(true)
	}
	if cfg.EnableUPnPDrop == nil {
		cfg.EnableUPnPDrop = BoolPtr(true)
	}
	if cfg.UPnPAllowDisableExt == nil {
		cfg.UPnPAllowDisableExt = BoolPtr(true)
	}
	if cfg.EnableLogFilter == nil {
		cfg.EnableLogFilter = BoolPtr(true)
	}
	cfg.LogFilterTopics = def(cfg.LogFilterTopics, "info,!fetch")
	if cfg.EnableConntrackTuning == nil {
		cfg.EnableConntrackTuning = BoolPtr(true)
	}
	cfg.ConntrackUDPTimeout = def(cfg.ConntrackUDPTimeout, "10s")
	if cfg.EnableFastTrack == nil {
		cfg.EnableFastTrack = BoolPtr(true)
	}

	cfg.IPv6PoolName = def(cfg.IPv6PoolName, "v6Pool")
	cfg.IPv6Interface = strings.TrimSpace(cfg.IPv6Interface)
	if cfg.IPv6PrefixLength <= 0 {
		cfg.IPv6PrefixLength = 64
	}
	if cfg.IPv6NDAdvertiseDNS == nil {
		cfg.IPv6NDAdvertiseDNS = BoolPtr(true)
	}
	if cfg.IPv6EnableFirewall == nil {
		cfg.IPv6EnableFirewall = BoolPtr(true)
	}
	if cfg.IPv6DropNonLAN == nil {
		cfg.IPv6DropNonLAN = BoolPtr(true)
	}

	cfg.EmailHost = def(cfg.EmailHost, "smtp.163.com")
	cfg.EmailPort = strings.TrimSpace(cfg.EmailPort)
	cfg.EmailTLS = strings.ToLower(strings.TrimSpace(cfg.EmailTLS))
	cfg.EmailUser = strings.TrimSpace(cfg.EmailUser)
	cfg.EmailFrom = strings.TrimSpace(cfg.EmailFrom)

	cfg.BackupEmailTo = strings.TrimSpace(cfg.BackupEmailTo)
	cfg.BackupPrefix = def(cfg.BackupPrefix, "ROS-Backup-")
	cfg.BackupInterval = def(cfg.BackupInterval, "3d")
	if cfg.BackupIncludeRSC == nil {
		cfg.BackupIncludeRSC = BoolPtr(true)
	}

	cfg.CFDDNSZoneID = strings.TrimSpace(cfg.CFDDNSZoneID)
	cfg.CFDDNSDomain = strings.TrimSpace(cfg.CFDDNSDomain)
	cfg.CFDDNSMailTo = strings.TrimSpace(cfg.CFDDNSMailTo)
	cfg.CFDDNSV4Interface = strings.TrimSpace(cfg.CFDDNSV4Interface)
	cfg.CFDDNSV6Interface = strings.TrimSpace(cfg.CFDDNSV6Interface)
	if cfg.CFDDNSRecordV4 == nil {
		cfg.CFDDNSRecordV4 = BoolPtr(true)
	}
	if cfg.CFDDNSRecordV6 == nil {
		cfg.CFDDNSRecordV6 = BoolPtr(true)
	}
	cfg.CFDDNSTitle = def(cfg.CFDDNSTitle, "[RouterOS]")
	if cfg.CFDDNSTTL <= 0 {
		cfg.CFDDNSTTL = 300
	}
	cfg.CFDDNSV4CacheList = def(cfg.CFDDNSV4CacheList, "pub_ip_cf")
	cfg.CFDDNSV6CacheList = def(cfg.CFDDNSV6CacheList, "pub_ipv6_cf")
	if cfg.CFDDNSSyncPubIP == nil {
		cfg.CFDDNSSyncPubIP = BoolPtr(true)
	}
	cfg.CFDDNSV4PubList = def(cfg.CFDDNSV4PubList, "pub_ip")
	cfg.CFDDNSFastInterval = def(cfg.CFDDNSFastInterval, "2m")
	cfg.CFDDNSSyncInterval = def(cfg.CFDDNSSyncInterval, "1d")
	if cfg.CFDDNSPPPOnUp == nil {
		cfg.CFDDNSPPPOnUp = BoolPtr(true)
	}
	cfg.LanRouteOptionName = def(cfg.LanRouteOptionName, "opt121-lan-routes")
	return cfg
}

func routerIPFromCalc(netCalc NetworkCalc) string {
	ip, _, _ := strings.Cut(strings.TrimSpace(netCalc.AdminIP), "/")
	return ip
}

func normalizeIPList(label, raw string) (string, error) {
	parts := strings.FieldsFunc(raw, func(r rune) bool {
		return r == ',' || r == ' ' || r == '\t' || r == '\n' || r == '\r'
	})
	var out []string
	seen := make(map[string]bool)
	for _, p := range parts {
		p = strings.TrimSpace(p)
		if p == "" {
			continue
		}
		addr, err := netip.ParseAddr(p)
		if err != nil || !addr.Is4() {
			return "", fmt.Errorf("无效的 %s IPv4 地址: %q", label, p)
		}
		s := addr.String()
		if !seen[s] {
			seen[s] = true
			out = append(out, s)
		}
	}
	if len(out) == 0 {
		return "", fmt.Errorf("%s 不能为空", label)
	}
	return strings.Join(out, ","), nil
}

// effectiveDHCPDNS resolves the DNS server list pushed to DHCPv4 clients, defaulting to the router's own IP.
func effectiveDHCPDNS(cfg SetupConfig, netCalc NetworkCalc) (string, error) {
	if strings.TrimSpace(cfg.DHCPDNS) == "" {
		return routerIPFromCalc(netCalc), nil
	}
	return normalizeIPList("dhcpDNS", cfg.DHCPDNS)
}

func effectiveWanEthName(cfg SetupConfig) string {
	if s := strings.TrimSpace(cfg.WanEthName); s != "" {
		return s
	}
	port := cfg.WanPort
	if port <= 0 {
		port = 1
	}
	return fmt.Sprintf("ether%d.wan", port)
}

func effectiveWanOutInterface(cfg SetupConfig) string {
	if cfg.WanMode == WanModeDHCP {
		return effectiveWanEthName(cfg)
	}
	return cfg.PPPoEName
}

func effectiveIPv6Interface(cfg SetupConfig) string {
	if s := strings.TrimSpace(cfg.IPv6Interface); s != "" {
		return s
	}
	return effectiveWanOutInterface(cfg)
}

func effectiveIPv6NDMTU(cfg SetupConfig) int {
	if cfg.IPv6NDMTU < 0 {
		return 0
	}
	if cfg.IPv6NDMTU > 0 {
		return cfg.IPv6NDMTU
	}
	if cfg.WanMode == WanModePPPoE {
		return 1492
	}
	return 0
}

func validatePort(name, val string) error {
	n, err := strconv.Atoi(strings.TrimSpace(val))
	if err != nil || n < 1 || n > 65535 {
		return fmt.Errorf("%s 必须是 1-65535 之间的端口号: %q", name, val)
	}
	return nil
}

func validateWanMode(mode string) error {
	if mode != WanModePPPoE && mode != WanModeDHCP {
		return fmt.Errorf("不支持的 wanMode %q，仅支持 pppoe 或 dhcp", mode)
	}
	return nil
}

func shouldEmitEmail(cfg SetupConfig) (bool, error) {
	if cfg.EnableEmail != nil {
		if !*cfg.EnableEmail {
			return false, nil
		}
		if strings.TrimSpace(cfg.EmailHost) == "" {
			return false, fmt.Errorf("已开启 Email 通知，缺少必填项: emailHost")
		}
		if strings.TrimSpace(cfg.EmailUser) == "" {
			return false, fmt.Errorf("已开启 Email 通知，缺少必填项: emailUser")
		}
		if cfg.EmailPassword == "" {
			return false, fmt.Errorf("已开启 Email 通知，缺少必填项: emailPassword")
		}
		return true, nil
	}
	// Legacy behavior when EnableEmail is nil: emit only when all three fields are populated.
	return strings.TrimSpace(cfg.EmailUser) != "" && cfg.EmailPassword != "" && strings.TrimSpace(cfg.EmailHost) != "", nil
}

// GenerateSetup builds the full RouterOS initialization script (setup.rsc) from modular generators.
func GenerateSetup(cfg SetupConfig) (*SetupResult, error) {
	cfg = WithSetupDefaults(cfg)

	if cfg.WanPort < 1 || cfg.WanPort > 64 {
		return nil, fmt.Errorf("wanPort 必须是 1-64 之间的网口序号: %d", cfg.WanPort)
	}
	if err := validateWanMode(cfg.WanMode); err != nil {
		return nil, err
	}
	if cfg.AdminUserPassword == "" {
		return nil, fmt.Errorf("缺少必填项: adminUserPassword")
	}
	if cfg.WanMode == WanModePPPoE {
		if cfg.PPPoEUser == "" {
			return nil, fmt.Errorf("缺少必填项: pppoeUser")
		}
		if cfg.PPPoEPassword == "" {
			return nil, fmt.Errorf("缺少必填项: pppoePassword")
		}
	}

	netCalc, err := CalculateNetwork(cfg.Subnet)
	if err != nil {
		return nil, err
	}
	netCalc, err = applyCustomNetworkOverrides(netCalc, cfg.RouterIP, cfg.DHCPGateway, cfg.DHCPPoolStart, cfg.DHCPPoolEnd)
	if err != nil {
		return nil, err
	}

	delaySec := IntOr(cfg.StartupDelaySec, 10)
	if delaySec < 0 || delaySec > 300 {
		return nil, fmt.Errorf("startupDelaySec 必须在 0-300 秒之间: %d", delaySec)
	}
	scriptFilename, err := validateScriptFilename(cfg.ScriptFilename)
	if err != nil {
		return nil, err
	}
	cfg.ScriptFilename = scriptFilename

	emitEmail, err := shouldEmitEmail(cfg)
	if err != nil {
		return nil, err
	}

	var b strings.Builder
	b.WriteString("# Generated by gsctl ros-setup\n")
	fmt.Fprintf(&b, "# Target RouterOS: %s+\n", cfg.TargetROSVersion)
	b.WriteString(":log info \"ros-setup: starting initialization\"\n")
	if delaySec > 0 {
		fmt.Fprintf(&b, ":delay %ds\n", delaySec)
	}

	// === 核心保底段（确保基础连通与可管理） ===
	// 1. 物理网口重命名 & 内网网桥 + DHCP
	ifaceBlock, err := buildSetupInterfacesAndLanDHCP(cfg, netCalc, true, true, false)
	if err != nil {
		return nil, err
	}
	b.WriteString("\n# === 1. 网口、内网网桥与 DHCP（核心） ===\n")
	b.WriteString(ifaceBlock)
	b.WriteString(":log info \"ros-setup: lan/dhcp ok\"\n")

	// 2. 外网接入 (PPPoE / DHCP) + NAT + DNS
	wanBlock, err := buildWANBlock(cfg, false)
	if err != nil {
		return nil, err
	}
	b.WriteString("\n# === 2. 外网接入 (WAN) 与 DNS（核心） ===\n")
	b.WriteString(wanBlock)
	b.WriteString(":log info \"ros-setup: wan/dns ok\"\n")

	// 3. 常见管理服务端口 (可选，默认开启)
	if BoolOr(cfg.EnableServices, true) {
		svcBlock, err := buildServicesConfigBlock(cfg)
		if err != nil {
			return nil, err
		}
		b.WriteString("\n# === 3. 管理服务端口（核心） ===\n")
		b.WriteString(svcBlock)
		b.WriteString(":log info \"ros-setup: services ok\"\n")
	}

	// 4. IPv4 基础防火墙 & DDNS (可选，默认开启)
	enableFW := BoolOr(cfg.EnableFirewall, true)
	if enableFW {
		fwBlock, err := buildIPv4FirewallBlock(cfg, netCalc, false)
		if err != nil {
			return nil, err
		}
		b.WriteString("\n# === 4. IPv4 基础防火墙与 DDNS（核心） ===\n")
		b.WriteString(fwBlock)
	}

	// 5. IPv4 FastTrack (可选，默认开启)
	enableFT := BoolOr(cfg.EnableFastTrack, true)
	if enableFT {
		ftBlock := buildIPv4FastTrackBlock(false, false)
		b.WriteString("\n# === 5. IPv4 FastTrack 加速（核心） ===\n")
		b.WriteString(ftBlock)
	}

	// 5.1 IPv4 forward 防护规则（放在 FastTrack 之后）
	if enableFW {
		fwdGuard, err := buildIPv4ForwardGuardBlock(cfg, false)
		if err != nil {
			return nil, err
		}
		b.WriteString("\n# === 5.1 IPv4 forward 基础防护（核心） ===\n")
		b.WriteString(fwdGuard)
		b.WriteString(":log info \"ros-setup: firewall ok\"\n")
	}

	// 6. 管理员账号（前置到选装包之前，确保任何选装失败都不会锁门）
	adminBlock, err := buildAdminBlock(cfg)
	if err != nil {
		return nil, err
	}
	b.WriteString("\n# === 6. 管理员账号（核心） ===\n")
	b.WriteString(adminBlock)
	b.WriteString(":log info \"ros-setup: admin ok\"\n")

	// === 选装附加段（逐段容错，单项失败不拖累整台启动） ===
	// 7. 时区与 NTP 对时 (默认开启)
	if BoolOr(cfg.EnableTimeNTP, true) {
		timeBlock, err := buildTimeNTPBlock(cfg, false)
		if err != nil {
			return nil, err
		}
		b.WriteString("\n# === 7. 时区与 NTP 对时（容错执行） ===\n")
		b.WriteString(wrapOptionalStep("time/ntp", timeBlock))
	}

	// 8. Email 通知 (可选)
	if emitEmail {
		emailBlock, err := buildEmailBlock(cfg)
		if err != nil {
			return nil, err
		}
		b.WriteString("\n# === 8. Email 邮件通知（容错执行） ===\n")
		b.WriteString(wrapOptionalStep("email", emailBlock))
	} else {
		b.WriteString("\n# emailUser, emailPassword, emailHost is not set, skip email setup\n")
	}

	// 9. IPv6 (DHCPv6 PD + SLAAC + 防火墙 + 按版本决定 fasttrack6)
	if cfg.EnableIPv6 {
		includeFT6 := enableFT && rosVersionAtLeast(cfg.TargetROSVersion, ROSVersion718)
		v6Block, err := buildIPv6Block(cfg, includeFT6, false)
		if err != nil {
			return nil, err
		}
		b.WriteString("\n# === 9. IPv6 (DHCPv6 PD + SLAAC + 防火墙，容错执行) ===\n")
		b.WriteString(wrapOptionalStep("ipv6", v6Block))
	}

	// 10. 自动备份 (可选)
	if cfg.EnableBackup {
		backupBlock, err := buildBackupBlock(cfg, false)
		if err != nil {
			return nil, err
		}
		b.WriteString("\n# === 10. 自动备份 (Backup + Scheduler，容错执行) ===\n")
		b.WriteString(wrapOptionalStep("backup", backupBlock))
	}

	// 11. Cloudflare DDNS (可选)
	if cfg.EnableCFDDNS {
		cfBlock, err := buildCFDDNSBlock(cfg, false)
		if err != nil {
			return nil, err
		}
		b.WriteString("\n# === 11. Cloudflare DDNS (双栈 + 兜底校准，容错执行) ===\n")
		b.WriteString(wrapOptionalStep("cf-ddns", cfBlock))
	}

	// 12. UPnP 开关与白名单 (可选)
	if cfg.EnableUPnP {
		upnpBlock, err := buildUPnPBlock(cfg, false)
		if err != nil {
			return nil, err
		}
		b.WriteString("\n# === 12. UPnP 开关与白名单（容错执行） ===\n")
		b.WriteString(wrapOptionalStep("upnp", upnpBlock))
	}

	// 12.1 跨网段旁路路由 (Option 121 + 静态路由 + Raw Notrack) 与自定义静态路由 (可选)
	if cfg.EnableLanRoutes {
		routesBlock, err := buildLanRoutesBlock(cfg, netCalc, false)
		if err != nil {
			return nil, err
		}
		if strings.TrimSpace(routesBlock) != "" {
			b.WriteString("\n# === 12.1 跨网段旁路路由与静态路由（容错执行） ===\n")
			b.WriteString(wrapOptionalStep("lan-routes", routesBlock))
		}
	}

	// 13. 日志降噪 (默认开启)
	if BoolOr(cfg.EnableLogFilter, true) {
		logBlock, err := buildLogFilterBlock(cfg)
		if err != nil {
			return nil, err
		}
		b.WriteString("\n# === 13. 日志降噪（容错执行） ===\n")
		b.WriteString(wrapOptionalStep("logging", logBlock))
	}

	// 14. 连接跟踪 UDP 超时 (默认开启)
	if BoolOr(cfg.EnableConntrackTuning, true) {
		ctBlock, err := buildConntrackBlock(cfg)
		if err != nil {
			return nil, err
		}
		b.WriteString("\n# === 14. 连接跟踪 UDP 超时（容错执行） ===\n")
		b.WriteString(wrapOptionalStep("conntrack", ctBlock))
	}

	// 14.1 二层管理 (MAC Telnet / MAC Winbox) 与邻居发现安全 (默认仅限 LAN)
	if l2Block := buildL2AccessHardeningBlock(cfg); l2Block != "" {
		b.WriteString("\n# === 14.1 二层管理与邻居发现安全（容错执行） ===\n")
		b.WriteString(wrapOptionalStep("l2-hardening", l2Block))
	}

	// 15. SSH 公钥与 SSH 参数 (可选，位于管理员账号创建之后)
	if cfg.EnableSSHConfig {
		sshBlock, err := buildSSHBlock(cfg, false, !BoolOr(cfg.EnableServices, true))
		if err != nil {
			return nil, err
		}
		b.WriteString("\n# === 15. SSH 公钥与 SSH 参数（容错执行） ===\n")
		b.WriteString(wrapOptionalStep("ssh", sshBlock))
	}

	// 16. 收尾清理含敏感凭据的初始化脚本文件
	if BoolOr(cfg.SelfDeleteScript, true) {
		qScriptName, err := QuoteROS(scriptFilename)
		if err != nil {
			return nil, err
		}
		b.WriteString("\n# === 16. 清理含凭据的临时脚本 ===\n")
		fmt.Fprintf(&b, ":do { /file remove [find name=%s] } on-error={}\n", qScriptName)
	}
	b.WriteString(":log info \"ros-setup: initialization finished\"\n")

	return &SetupResult{
		ScriptFilename: scriptFilename,
		Network:        netCalc,
		Script:         b.String(),
		Warnings:       buildSetupWarnings(cfg, &netCalc, emitEmail),
	}, nil
}
