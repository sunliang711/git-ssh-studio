package ros

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

var validConfigKey = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)

// ParseConfig parses a RouterOS config file containing key=value directives and optional mappings=(...).
// When strictSetupOnly is true, only ros-setup keys are accepted (matching ros-setup.sh -c).
func ParseConfig(raw string, strictSetupOnly bool) (*ParsedConfig, error) {
	res := &ParsedConfig{Raw: raw}
	lines := strings.Split(strings.ReplaceAll(raw, "\r\n", "\n"), "\n")

	inMappings := false
	for i, origLine := range lines {
		lineNo := i + 1
		trimmed := strings.TrimSpace(origLine)

		if inMappings {
			if trimmed == "" || strings.HasPrefix(trimmed, "#") {
				continue
			}
			if idx := strings.Index(trimmed, ")"); idx >= 0 {
				before := strings.TrimSpace(trimmed[:idx])
				if before != "" {
					if err := appendMappingItems(&res.PortMapping.Mappings, before, lineNo); err != nil {
						return nil, err
					}
				}
				inMappings = false
				continue
			}
			if err := appendMappingItems(&res.PortMapping.Mappings, trimmed, lineNo); err != nil {
				return nil, err
			}
			continue
		}

		if trimmed == "" || strings.HasPrefix(trimmed, "#") {
			continue
		}

		eqIdx := strings.IndexByte(trimmed, '=')
		if eqIdx < 0 {
			return nil, fmt.Errorf("第 %d 行配置格式无效: 缺少 '='", lineNo)
		}

		key := strings.TrimSpace(trimmed[:eqIdx])
		val := strings.TrimSpace(trimmed[eqIdx+1:])
		if !validConfigKey.MatchString(key) {
			return nil, fmt.Errorf("第 %d 行配置键名无效: %q", lineNo, key)
		}

		if key == "mappings" && strings.HasPrefix(val, "(") {
			if strictSetupOnly {
				return nil, fmt.Errorf("不支持的 ros-setup 配置键: %s", key)
			}
			inner := strings.TrimSpace(val[1:])
			if closeIdx := strings.Index(inner, ")"); closeIdx >= 0 {
				before := strings.TrimSpace(inner[:closeIdx])
				if before != "" {
					if err := appendMappingItems(&res.PortMapping.Mappings, before, lineNo); err != nil {
						return nil, err
					}
				}
			} else {
				if inner != "" {
					if err := appendMappingItems(&res.PortMapping.Mappings, inner, lineNo); err != nil {
						return nil, err
					}
				}
				inMappings = true
			}
			continue
		}

		if err := applyConfigKey(res, key, val, strictSetupOnly); err != nil {
			return nil, err
		}
	}

	if inMappings {
		return nil, fmt.Errorf("mappings=( 缺少闭合括号 ')'")
	}

	return res, nil
}

func applyConfigKey(res *ParsedConfig, key, val string, strictSetupOnly bool) error {
	if isSetupKey(key) {
		if err := setSetupField(&res.Setup, key, val); err != nil {
			return err
		}
		if key == "subnet" {
			res.PortMapping.Subnet = unquoteBashScalar(val)
		}
		if key == "brName" && res.PortMapping.Bridge == "" {
			res.PortMapping.Bridge = unquoteBashScalar(val)
		}
		if key == "pppoeName" && res.PortMapping.WAN == "" {
			res.PortMapping.WAN = unquoteBashScalar(val)
		}
		return nil
	}

	if strictSetupOnly {
		return fmt.Errorf("不支持的 ros-setup 配置键: %s", key)
	}

	unquoted := unquoteBashScalar(val)
	switch key {
	case "gateway":
		res.PortMapping.Gateway = unquoted
	case "bridge":
		res.PortMapping.Bridge = unquoted
		if res.Setup.BrName == "" {
			res.Setup.BrName = unquoted
		}
	case "wan":
		res.PortMapping.WAN = unquoted
		if res.Setup.PPPoEName == "" {
			res.Setup.PPPoEName = unquoted
		}
	case "dynWanTag":
		res.PortMapping.DynWanTag = unquoted
	case "hairpinTag":
		res.PortMapping.HairpinTag = unquoted
	case "addressList":
		res.PortMapping.AddressList = unquoted
		if res.Setup.CFDDNSV4PubList == "" {
			res.Setup.CFDDNSV4PubList = unquoted
		}
	default:
		return fmt.Errorf("不支持的配置键: %s", key)
	}
	return nil
}

func isSetupKey(key string) bool {
	switch key {
	case "targetROSVersion", "startupDelaySec", "selfDeleteScript", "scriptFilename",
		"subnet", "routerIP", "dhcpGateway", "dhcpDNS", "pppoeUser", "pppoePassword", "emailUser", "emailFrom", "emailPassword", "emailHost",
		"emailPort", "emailTLS", "enableEmail",
		"sshPort", "wwwPort", "winboxPort", "enableServices",
		"sshLanOnly", "wwwLanOnly", "winboxLanOnly", "disableLegacySvcs", "macServerLanOnly", "neighborDiscoveryLanOnly",
		"enableMgmtBruteForceGuard", "mgmtGuardMaxAttempts", "mgmtGuardWindow", "mgmtGuardBanDuration", "mgmtWhitelist",
		"enableMgmtModeSwitch", "mgmtDefaultMode",
		"adminUser", "adminUserPassword", "disableDefaultAdmin",
		"dnsServer", "dnsCacheSize", "brName", "poolName", "dhcpPoolStart", "dhcpPoolEnd", "leaseTime", "wanPort", "wanEthName",
		"enableTimeNTP", "timeZone", "enableNTP", "ntpServers",
		"wanMode", "pppoeName", "enableModemAccess", "modemInterfaceIP",
		"enableSSHConfig", "sshStrongCrypto", "sshPublicKey", "sshKeyComment", "sshHostKeyType", "sshKnownHostsValidation",
		"enableFirewall", "lanListName", "enableDDNS", "enableUPnPDrop",
		"enableUPnP", "upnpAllowDisableExt", "upnpWhitelist",
		"enableLogFilter", "logFilterTopics", "enableConntrackTuning", "conntrackUDPTimeout",
		"enableFastTrack",
		"enableIPv6", "ipv6PoolName", "ipv6PrefixLength", "ipv6Interface",
		"ipv6NDMTU", "ipv6NDAdvertiseDNS", "ipv6EnableFirewall", "ipv6DropNonLAN",
		"enableBackup", "backupEmailTo", "backupPrefix", "backupInterval",
		"backupEncrypt", "backupPassword", "backupIncludeRSC",
		"enableCFDDNS", "cfDdnsZoneId", "cfDdnsToken", "cfDdnsDomain",
		"cfDdnsRecordV4", "cfDdnsRecordV6", "cfDdnsEmailTo", "cfDdnsTitle",
		"cfDdnsTTL", "cfDdnsProxied", "cfDdnsV4Interface", "cfDdnsV6Interface",
		"cfDdnsV4CacheList", "cfDdnsV6CacheList", "cfDdnsSyncPubIP", "cfDdnsV4PubList", "cfDdnsFastInterval", "cfDdnsSyncInterval", "cfDdnsPppOnUp",
		"enableLanRoutes", "lanRouteOptionName", "lanRoutes", "staticRoutes":
		return true
	default:
		return false
	}
}

func parseConfigBool(key, val string) (bool, error) {
	switch strings.ToLower(strings.TrimSpace(val)) {
	case "true", "1", "yes", "on":
		return true, nil
	case "false", "0", "no", "off":
		return false, nil
	default:
		return false, fmt.Errorf("配置项 %s 需要布尔值 (true/false)，收到 %q", key, val)
	}
}

func setSetupField(cfg *SetupConfig, key, val string) error {
	switch key {
	case "targetROSVersion":
		cfg.TargetROSVersion = strings.TrimSpace(val)
	case "startupDelaySec":
		if strings.TrimSpace(val) != "" {
			n, err := strconv.Atoi(strings.TrimSpace(val))
			if err != nil {
				return fmt.Errorf("配置项 startupDelaySec 需要整数，收到 %q", val)
			}
			cfg.StartupDelaySec = IntPtr(n)
		}
	case "selfDeleteScript":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.SelfDeleteScript = BoolPtr(b)
	case "scriptFilename":
		cfg.ScriptFilename = strings.TrimSpace(val)
	case "subnet":
		cfg.Subnet = val
	case "routerIP":
		cfg.RouterIP = val
	case "dhcpGateway":
		cfg.DHCPGateway = val
	case "dhcpDNS":
		cfg.DHCPDNS = val
	case "pppoeUser":
		cfg.PPPoEUser = val
	case "pppoePassword":
		cfg.PPPoEPassword = val
	case "emailUser":
		cfg.EmailUser = val
	case "emailFrom":
		cfg.EmailFrom = val
	case "emailPassword":
		cfg.EmailPassword = val
	case "emailHost":
		cfg.EmailHost = val
	case "emailPort":
		cfg.EmailPort = val
	case "emailTLS":
		cfg.EmailTLS = val
	case "enableEmail":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.EnableEmail = BoolPtr(b)
	case "sshPort":
		cfg.SSHPort = val
	case "wwwPort":
		cfg.WWWPort = val
	case "winboxPort":
		cfg.WinboxPort = val
	case "enableServices":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.EnableServices = BoolPtr(b)
	case "sshLanOnly":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.SSHLanOnly = BoolPtr(b)
	case "wwwLanOnly":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.WWWLanOnly = BoolPtr(b)
	case "winboxLanOnly":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.WinboxLanOnly = BoolPtr(b)
	case "disableLegacySvcs":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.DisableLegacySvcs = BoolPtr(b)
	case "macServerLanOnly":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.MacServerLanOnly = BoolPtr(b)
	case "neighborDiscoveryLanOnly":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.NeighborDiscoveryLanOnly = BoolPtr(b)
	case "enableMgmtBruteForceGuard":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.EnableMgmtBruteForceGuard = BoolPtr(b)
	case "mgmtGuardMaxAttempts":
		if strings.TrimSpace(val) != "" {
			n, err := strconv.Atoi(strings.TrimSpace(val))
			if err != nil {
				return fmt.Errorf("配置项 mgmtGuardMaxAttempts 需要整数，收到 %q", val)
			}
			cfg.MgmtGuardMaxAttempts = n
		}
	case "mgmtGuardWindow":
		cfg.MgmtGuardWindow = val
	case "mgmtGuardBanDuration":
		cfg.MgmtGuardBanDuration = val
	case "mgmtWhitelist":
		cfg.MgmtWhitelist = val
	case "enableMgmtModeSwitch":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.EnableMgmtModeSwitch = b
	case "mgmtDefaultMode":
		cfg.MgmtDefaultMode = val
	case "adminUser":
		cfg.AdminUser = val
	case "adminUserPassword":
		cfg.AdminUserPassword = val
	case "disableDefaultAdmin":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.DisableDefaultAdmin = BoolPtr(b)
	case "dnsServer":
		cfg.DNSServer = val
	case "dnsCacheSize":
		cfg.DNSCacheSize = val
	case "brName":
		cfg.BrName = val
	case "poolName":
		cfg.PoolName = val
	case "dhcpPoolStart":
		cfg.DHCPPoolStart = val
	case "dhcpPoolEnd":
		cfg.DHCPPoolEnd = val
	case "leaseTime":
		cfg.LeaseTime = val
	case "enableTimeNTP":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.EnableTimeNTP = BoolPtr(b)
	case "timeZone":
		cfg.TimeZone = val
	case "enableNTP":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.EnableNTP = BoolPtr(b)
	case "ntpServers":
		cfg.NTPServers = val
	case "enableSSHConfig":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.EnableSSHConfig = b
	case "sshPublicKey":
		cfg.SSHPublicKey = val
	case "sshKeyComment":
		cfg.SSHKeyComment = val
	case "sshHostKeyType":
		cfg.SSHHostKeyType = val
	case "sshStrongCrypto":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.SSHStrongCrypto = BoolPtr(b)
	case "sshKnownHostsValidation":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.SSHKnownHostsValidation = BoolPtr(b)
	case "enableUPnP":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.EnableUPnP = b
	case "upnpAllowDisableExt":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.UPnPAllowDisableExt = BoolPtr(b)
	case "upnpWhitelist":
		cfg.UPnPWhitelist = val
	case "enableLogFilter":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.EnableLogFilter = BoolPtr(b)
	case "logFilterTopics":
		cfg.LogFilterTopics = val
	case "enableConntrackTuning":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.EnableConntrackTuning = BoolPtr(b)
	case "conntrackUDPTimeout":
		cfg.ConntrackUDPTimeout = val
	case "wanPort":
		if strings.TrimSpace(val) != "" {
			n, err := strconv.Atoi(strings.TrimSpace(val))
			if err != nil {
				return fmt.Errorf("配置项 wanPort 需要整数，收到 %q", val)
			}
			cfg.WanPort = n
		}
	case "wanEthName":
		cfg.WanEthName = val
	case "wanMode":
		cfg.WanMode = strings.ToLower(strings.TrimSpace(val))
	case "pppoeName":
		cfg.PPPoEName = val
	case "enableModemAccess":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.EnableModemAccess = b
	case "modemInterfaceIP":
		cfg.ModemInterfaceIP = val
	case "enableFirewall":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.EnableFirewall = BoolPtr(b)
	case "lanListName":
		// Deprecated: kept for backward-compatible parsing of legacy .conf files; no longer generated.
	case "enableDDNS":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.EnableDDNS = BoolPtr(b)
	case "enableUPnPDrop":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.EnableUPnPDrop = BoolPtr(b)
	case "enableFastTrack":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.EnableFastTrack = BoolPtr(b)
	case "enableIPv6":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.EnableIPv6 = b
	case "ipv6PoolName":
		cfg.IPv6PoolName = val
	case "ipv6PrefixLength":
		if strings.TrimSpace(val) != "" {
			n, err := strconv.Atoi(strings.TrimSpace(val))
			if err != nil {
				return fmt.Errorf("配置项 ipv6PrefixLength 需要整数，收到 %q", val)
			}
			cfg.IPv6PrefixLength = n
		}
	case "ipv6Interface":
		cfg.IPv6Interface = val
	case "ipv6NDMTU":
		if strings.TrimSpace(val) != "" {
			n, err := strconv.Atoi(strings.TrimSpace(val))
			if err != nil {
				return fmt.Errorf("配置项 ipv6NDMTU 需要整数，收到 %q", val)
			}
			cfg.IPv6NDMTU = n
		}
	case "ipv6NDAdvertiseDNS":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.IPv6NDAdvertiseDNS = BoolPtr(b)
	case "ipv6EnableFirewall":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.IPv6EnableFirewall = BoolPtr(b)
	case "ipv6DropNonLAN":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.IPv6DropNonLAN = BoolPtr(b)
	case "enableBackup":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.EnableBackup = b
	case "backupEmailTo":
		cfg.BackupEmailTo = val
	case "backupPrefix":
		cfg.BackupPrefix = val
	case "backupInterval":
		cfg.BackupInterval = val
	case "backupEncrypt":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.BackupEncrypt = b
	case "backupPassword":
		cfg.BackupPassword = val
	case "backupIncludeRSC":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.BackupIncludeRSC = BoolPtr(b)
	case "enableCFDDNS":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.EnableCFDDNS = b
	case "cfDdnsZoneId":
		cfg.CFDDNSZoneID = val
	case "cfDdnsToken":
		cfg.CFDDNSToken = val
	case "cfDdnsDomain":
		cfg.CFDDNSDomain = val
	case "cfDdnsRecordV4":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.CFDDNSRecordV4 = BoolPtr(b)
	case "cfDdnsRecordV6":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.CFDDNSRecordV6 = BoolPtr(b)
	case "cfDdnsEmailTo":
		cfg.CFDDNSMailTo = val
	case "cfDdnsTitle":
		cfg.CFDDNSTitle = val
	case "cfDdnsTTL":
		if strings.TrimSpace(val) != "" {
			n, err := strconv.Atoi(strings.TrimSpace(val))
			if err != nil {
				return fmt.Errorf("配置项 cfDdnsTTL 需要整数，收到 %q", val)
			}
			cfg.CFDDNSTTL = n
		}
	case "cfDdnsProxied":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.CFDDNSProxied = b
	case "cfDdnsV4Interface":
		cfg.CFDDNSV4Interface = val
	case "cfDdnsV6Interface":
		cfg.CFDDNSV6Interface = val
	case "cfDdnsV4CacheList":
		cfg.CFDDNSV4CacheList = val
	case "cfDdnsV6CacheList":
		cfg.CFDDNSV6CacheList = val
	case "cfDdnsSyncPubIP":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.CFDDNSSyncPubIP = BoolPtr(b)
	case "cfDdnsV4PubList":
		cfg.CFDDNSV4PubList = val
	case "cfDdnsFastInterval":
		cfg.CFDDNSFastInterval = val
	case "cfDdnsSyncInterval":
		cfg.CFDDNSSyncInterval = val
	case "cfDdnsPppOnUp":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.CFDDNSPPPOnUp = BoolPtr(b)
	case "enableLanRoutes":
		b, err := parseConfigBool(key, val)
		if err != nil {
			return err
		}
		cfg.EnableLanRoutes = b
	case "lanRouteOptionName":
		cfg.LanRouteOptionName = val
	case "lanRoutes":
		routes, err := parseLanRoutesConfig(val)
		if err != nil {
			return err
		}
		cfg.LanRoutes = routes
	case "staticRoutes":
		routes, err := parseStaticRoutesConfig(val)
		if err != nil {
			return err
		}
		cfg.StaticRoutes = routes
	}
	return nil
}

func parseLanRoutesConfig(raw string) ([]LanRouteConfig, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil, nil
	}
	var out []LanRouteConfig
	for i, item := range strings.Split(trimmed, ",") {
		entry := strings.TrimSpace(item)
		if entry == "" {
			continue
		}
		parts := strings.Split(entry, "|")
		if len(parts) < 2 {
			return nil, fmt.Errorf("lanRoutes 第 %d 项格式无效 (需要 dstAddress|gateway): %q", i+1, entry)
		}
		dst := strings.TrimSpace(parts[0])
		gw := strings.TrimSpace(parts[1])
		if dst == "" || gw == "" {
			return nil, fmt.Errorf("lanRoutes 第 %d 项缺少目标网段或网关: %q", i+1, entry)
		}
		r := LanRouteConfig{DstAddress: dst, Gateway: gw}
		if len(parts) > 2 {
			r.Comment = strings.TrimSpace(parts[2])
		}
		if len(parts) > 3 && strings.TrimSpace(parts[3]) != "" {
			b, err := parseConfigBool("lanRoutes.option121", parts[3])
			if err != nil {
				return nil, err
			}
			r.Option121 = BoolPtr(b)
		}
		if len(parts) > 4 && strings.TrimSpace(parts[4]) != "" {
			b, err := parseConfigBool("lanRoutes.rawNotrack", parts[4])
			if err != nil {
				return nil, err
			}
			r.RawNotrack = BoolPtr(b)
		}
		if len(parts) > 5 && strings.TrimSpace(parts[5]) != "" {
			b, err := parseConfigBool("lanRoutes.staticRoute", parts[5])
			if err != nil {
				return nil, err
			}
			r.StaticRoute = BoolPtr(b)
		}
		out = append(out, r)
	}
	return out, nil
}

func parseStaticRoutesConfig(raw string) ([]StaticRouteConfig, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil, nil
	}
	var out []StaticRouteConfig
	for i, item := range strings.Split(trimmed, ",") {
		entry := strings.TrimSpace(item)
		if entry == "" {
			continue
		}
		parts := strings.Split(entry, "|")
		if len(parts) < 2 {
			return nil, fmt.Errorf("staticRoutes 第 %d 项格式无效 (需要 dstAddress|gateway): %q", i+1, entry)
		}
		dst := strings.TrimSpace(parts[0])
		gw := strings.TrimSpace(parts[1])
		if dst == "" || gw == "" {
			return nil, fmt.Errorf("staticRoutes 第 %d 项缺少目标网段或网关: %q", i+1, entry)
		}
		sr := StaticRouteConfig{DstAddress: dst, Gateway: gw}
		if len(parts) > 2 {
			sr.RoutingTable = strings.TrimSpace(parts[2])
		}
		if len(parts) > 3 && strings.TrimSpace(parts[3]) != "" {
			n, err := strconv.Atoi(strings.TrimSpace(parts[3]))
			if err != nil {
				return nil, fmt.Errorf("staticRoutes 第 %d 项 distance 需要整数: %q", i+1, parts[3])
			}
			sr.Distance = n
		}
		if len(parts) > 4 {
			sr.CheckGateway = strings.TrimSpace(parts[4])
		}
		if len(parts) > 5 {
			sr.Comment = strings.TrimSpace(parts[5])
		}
		out = append(out, sr)
	}
	return out, nil
}

func unquoteBashScalar(s string) string {
	if len(s) >= 2 {
		if (s[0] == '"' && s[len(s)-1] == '"') || (s[0] == '\'' && s[len(s)-1] == '\'') {
			return s[1 : len(s)-1]
		}
	}
	return s
}

func appendMappingItems(dst *[]PortMapping, chunk string, lineNo int) error {
	// Strip trailing inline comment outside quotes if any, then parse quoted entries or raw entry.
	chunk = strings.TrimSpace(chunk)
	if chunk == "" || strings.HasPrefix(chunk, "#") {
		return nil
	}
	if strings.HasPrefix(chunk, "\"") || strings.HasPrefix(chunk, "'") {
		quote := chunk[0]
		end := strings.IndexByte(chunk[1:], quote)
		if end < 0 {
			return fmt.Errorf("第 %d 行 mapping 引号未闭合: %s", lineNo, chunk)
		}
		entry := chunk[1 : 1+end]
		m, err := parseMappingEntry(entry, lineNo)
		if err != nil {
			return err
		}
		*dst = append(*dst, m)
		return nil
	}

	m, err := parseMappingEntry(chunk, lineNo)
	if err != nil {
		return err
	}
	*dst = append(*dst, m)
	return nil
}

func parseMappingEntry(entry string, lineNo int) (PortMapping, error) {
	parts := strings.Split(entry, "|")
	if len(parts) < 3 {
		return PortMapping{}, fmt.Errorf("第 %d 行 mapping 格式无效 (至少需要 protocol|dstPort|toAddresses): %q", lineNo, entry)
	}
	get := func(idx int) string {
		if idx >= len(parts) {
			return ""
		}
		return strings.TrimSpace(parts[idx])
	}
	m := PortMapping{
		Protocol:    get(0),
		DstPort:     get(1),
		ToAddresses: get(2),
		ToPorts:     get(3),
		Comment:     get(4),
		SrcAddress:  get(5),
	}
	if m.Protocol == "" || m.DstPort == "" || m.ToAddresses == "" {
		return PortMapping{}, fmt.Errorf("第 %d 行 mapping 缺少 protocol/dstPort/toAddresses: %q", lineNo, entry)
	}
	return m, nil
}

// RenderUpdatedConfig updates port-mapping keys and mappings=(...) in orig (or renders a fresh config).
func RenderUpdatedConfig(orig string, pm PortMappingConfig) string {
	scalarUpdates := []struct {
		key string
		val string
	}{
		{"gateway", pm.Gateway},
		{"subnet", pm.Subnet},
		{"bridge", pm.Bridge},
		{"wan", pm.WAN},
		{"dynWanTag", pm.DynWanTag},
		{"hairpinTag", pm.HairpinTag},
		{"addressList", pm.AddressList},
	}

	mappingsBlock := renderMappingsBlock(pm.Mappings)

	if strings.TrimSpace(orig) == "" {
		var b strings.Builder
		for _, kv := range scalarUpdates {
			if kv.val != "" {
				b.WriteString(kv.key)
				b.WriteByte('=')
				b.WriteString(kv.val)
				b.WriteByte('\n')
			}
		}
		b.WriteString("\n# format\n")
		b.WriteString("# \"protocol|dstPort|toAddresses|toPorts|comment|srcAddress\"\n")
		b.WriteString(mappingsBlock)
		b.WriteByte('\n')
		return b.String()
	}

	updateMap := make(map[string]string, len(scalarUpdates))
	seen := make(map[string]bool, len(scalarUpdates))
	for _, kv := range scalarUpdates {
		updateMap[kv.key] = kv.val
	}

	lines := strings.Split(strings.ReplaceAll(orig, "\r\n", "\n"), "\n")
	var out []string
	inMappings := false
	replacedMappings := false

	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if inMappings {
			if strings.Contains(trimmed, ")") {
				inMappings = false
			}
			continue
		}
		if strings.HasPrefix(trimmed, "mappings=(") || strings.HasPrefix(trimmed, "mappings =(") || strings.HasPrefix(trimmed, "mappings = (") {
			if !strings.Contains(trimmed, ")") {
				inMappings = true
			}
			out = append(out, strings.Split(mappingsBlock, "\n")...)
			replacedMappings = true
			continue
		}
		if trimmed != "" && !strings.HasPrefix(trimmed, "#") {
			if eq := strings.IndexByte(trimmed, '='); eq > 0 {
				k := strings.TrimSpace(trimmed[:eq])
				if newVal, ok := updateMap[k]; ok {
					seen[k] = true
					if newVal == "" {
						// Keep empty assignment only if it wasn't cleared, or drop? Keep key= if present.
						out = append(out, k+"=")
					} else {
						out = append(out, k+"="+newVal)
					}
					continue
				}
			}
		}
		out = append(out, line)
	}

	// Insert missing non-empty keys right before mappings=( or at top.
	var missing []string
	for _, kv := range scalarUpdates {
		if !seen[kv.key] && kv.val != "" {
			missing = append(missing, kv.key+"="+kv.val)
		}
	}
	if len(missing) > 0 {
		out = append(missing, out...)
	}
	if !replacedMappings {
		if len(out) > 0 && out[len(out)-1] != "" {
			out = append(out, "")
		}
		out = append(out, strings.Split(mappingsBlock, "\n")...)
	}

	rendered := strings.Join(out, "\n")
	if !strings.HasSuffix(rendered, "\n") {
		rendered += "\n"
	}
	return rendered
}

func renderMappingsBlock(mappings []PortMapping) string {
	var b strings.Builder
	b.WriteString("mappings=(\n")
	for _, m := range mappings {
		line := formatMappingLine(m)
		b.WriteByte('"')
		b.WriteString(line)
		b.WriteString("\"\n")
	}
	b.WriteByte(')')
	return b.String()
}

func formatMappingLine(m PortMapping) string {
	protocol := strings.TrimSpace(m.Protocol)
	dstPort := strings.TrimSpace(m.DstPort)
	toAddr := strings.TrimSpace(m.ToAddresses)
	toPorts := strings.TrimSpace(m.ToPorts)
	comment := strings.TrimSpace(m.Comment)
	srcAddr := strings.TrimSpace(m.SrcAddress)

	if srcAddr != "" {
		return strings.Join([]string{protocol, dstPort, toAddr, toPorts, comment, srcAddr}, "|")
	}
	return strings.Join([]string{protocol, dstPort, toAddr, toPorts, comment}, "|")
}
