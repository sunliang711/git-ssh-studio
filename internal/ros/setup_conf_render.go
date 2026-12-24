package ros

import (
	"fmt"
	"strconv"
	"strings"
)

// RenderUpdatedSetupConfig updates ros-setup key=value lines in orig while preserving portMapping directives.
func RenderUpdatedSetupConfig(orig string, cfg SetupConfig, redactSecrets bool) string {
	cfg = WithSetupDefaults(cfg)

	secretPair := func(key, val string) (string, string, bool) {
		if redactSecrets || val == "" {
			return key, "", false
		}
		return key, val, true
	}
	boolStr := func(b bool) string {
		if b {
			return "true"
		}
		return "false"
	}

	type kv struct {
		key  string
		val  string
		emit bool
	}

	ordered := []kv{
		{"targetROSVersion", cfg.TargetROSVersion, true},
		{"startupDelaySec", strconv.Itoa(IntOr(cfg.StartupDelaySec, 10)), true},
		{"selfDeleteScript", boolStr(BoolOr(cfg.SelfDeleteScript, true)), true},
		{"scriptFilename", cfg.ScriptFilename, true},

		{"subnet", cfg.Subnet, true},
		{"routerIP", cfg.RouterIP, cfg.RouterIP != ""},
		{"dhcpGateway", cfg.DHCPGateway, cfg.DHCPGateway != ""},
		{"dhcpDNS", cfg.DHCPDNS, cfg.DHCPDNS != ""},
		{"dnsServer", cfg.DNSServer, true},
		{"dnsCacheSize", cfg.DNSCacheSize, true},
		{"brName", cfg.BrName, true},
		{"poolName", cfg.PoolName, true},
		{"dhcpPoolStart", cfg.DHCPPoolStart, cfg.DHCPPoolStart != ""},
		{"dhcpPoolEnd", cfg.DHCPPoolEnd, cfg.DHCPPoolEnd != ""},
		{"leaseTime", cfg.LeaseTime, true},
		{"wanPort", strconv.Itoa(cfg.WanPort), true},
		{"wanEthName", cfg.WanEthName, cfg.WanEthName != ""},

		{"enableTimeNTP", boolStr(BoolOr(cfg.EnableTimeNTP, true)), true},
		{"timeZone", cfg.TimeZone, true},
		{"enableNTP", boolStr(BoolOr(cfg.EnableNTP, true)), true},
		{"ntpServers", cfg.NTPServers, true},

		{"wanMode", cfg.WanMode, true},
		{"pppoeName", cfg.PPPoEName, true},
		{"pppoeUser", cfg.PPPoEUser, cfg.PPPoEUser != ""},
		func() kv { k, v, ok := secretPair("pppoePassword", cfg.PPPoEPassword); return kv{k, v, ok} }(),
		{"enableModemAccess", boolStr(cfg.EnableModemAccess), true},
		{"modemInterfaceIP", cfg.ModemInterfaceIP, cfg.EnableModemAccess || cfg.ModemInterfaceIP != ""},

		{"adminUser", cfg.AdminUser, true},
		func() kv { k, v, ok := secretPair("adminUserPassword", cfg.AdminUserPassword); return kv{k, v, ok} }(),
		{"disableDefaultAdmin", boolStr(BoolOr(cfg.DisableDefaultAdmin, true)), true},

		{"enableServices", boolStr(BoolOr(cfg.EnableServices, true)), true},
		{"sshPort", cfg.SSHPort, true},
		{"wwwPort", cfg.WWWPort, true},
		{"winboxPort", cfg.WinboxPort, true},
		{"sshLanOnly", boolStr(BoolOr(cfg.SSHLanOnly, false)), true},
		{"wwwLanOnly", boolStr(BoolOr(cfg.WWWLanOnly, true)), true},
		{"winboxLanOnly", boolStr(BoolOr(cfg.WinboxLanOnly, false)), true},
		{"disableLegacySvcs", boolStr(BoolOr(cfg.DisableLegacySvcs, true)), true},
		{"macServerLanOnly", boolStr(BoolOr(cfg.MacServerLanOnly, true)), true},
		{"neighborDiscoveryLanOnly", boolStr(BoolOr(cfg.NeighborDiscoveryLanOnly, true)), true},
		{"enableMgmtBruteForceGuard", boolStr(BoolOr(cfg.EnableMgmtBruteForceGuard, true)), true},
		{"mgmtGuardMaxAttempts", strconv.Itoa(cfg.MgmtGuardMaxAttempts), true},
		{"mgmtGuardWindow", cfg.MgmtGuardWindow, true},
		{"mgmtGuardBanDuration", cfg.MgmtGuardBanDuration, true},
		{"mgmtWhitelist", strings.ReplaceAll(strings.ReplaceAll(strings.TrimSpace(cfg.MgmtWhitelist), "\r\n", ","), "\n", ","), strings.TrimSpace(cfg.MgmtWhitelist) != ""},
		{"enableMgmtModeSwitch", boolStr(cfg.EnableMgmtModeSwitch), true},
		{"mgmtDefaultMode", effectiveMgmtDefaultMode(cfg), cfg.EnableMgmtModeSwitch || strings.TrimSpace(cfg.MgmtDefaultMode) != ""},

		{"enableSSHConfig", boolStr(cfg.EnableSSHConfig), true},
		{"sshStrongCrypto", boolStr(BoolOr(cfg.SSHStrongCrypto, true)), true},
		{"sshPublicKey", strings.TrimSpace(cfg.SSHPublicKey), strings.TrimSpace(cfg.SSHPublicKey) != ""},
		{"sshKeyComment", strings.TrimSpace(cfg.SSHKeyComment), strings.TrimSpace(cfg.SSHKeyComment) != ""},
		{"sshHostKeyType", strings.TrimSpace(cfg.SSHHostKeyType), strings.TrimSpace(cfg.SSHHostKeyType) != ""},
		{"sshKnownHostsValidation", boolStr(BoolOr(cfg.SSHKnownHostsValidation, false)), cfg.SSHKnownHostsValidation != nil},

		{"enableFirewall", boolStr(BoolOr(cfg.EnableFirewall, true)), true},
		{"enableDDNS", boolStr(BoolOr(cfg.EnableDDNS, true)), true},
		{"enableUPnPDrop", boolStr(BoolOr(cfg.EnableUPnPDrop, true)), true},

		{"enableUPnP", boolStr(cfg.EnableUPnP), true},
		{"upnpAllowDisableExt", boolStr(BoolOr(cfg.UPnPAllowDisableExt, true)), true},
		{"upnpWhitelist", strings.ReplaceAll(strings.ReplaceAll(strings.TrimSpace(cfg.UPnPWhitelist), "\r\n", ","), "\n", ","), strings.TrimSpace(cfg.UPnPWhitelist) != ""},

		{"enableLogFilter", boolStr(BoolOr(cfg.EnableLogFilter, true)), true},
		{"logFilterTopics", cfg.LogFilterTopics, true},
		{"enableConntrackTuning", boolStr(BoolOr(cfg.EnableConntrackTuning, true)), true},
		{"conntrackUDPTimeout", cfg.ConntrackUDPTimeout, true},

		{"enableFastTrack", boolStr(BoolOr(cfg.EnableFastTrack, true)), true},

		{"enableIPv6", boolStr(cfg.EnableIPv6), true},
		{"ipv6PoolName", cfg.IPv6PoolName, true},
		{"ipv6PrefixLength", strconv.Itoa(cfg.IPv6PrefixLength), true},
		{"ipv6Interface", cfg.IPv6Interface, cfg.IPv6Interface != ""},
		{"ipv6NDMTU", strconv.Itoa(cfg.IPv6NDMTU), cfg.IPv6NDMTU > 0},
		{"ipv6NDAdvertiseDNS", boolStr(BoolOr(cfg.IPv6NDAdvertiseDNS, true)), true},
		{"ipv6EnableFirewall", boolStr(BoolOr(cfg.IPv6EnableFirewall, true)), true},
		{"ipv6DropNonLAN", boolStr(BoolOr(cfg.IPv6DropNonLAN, true)), true},

		{"enableEmail", boolStr(BoolOr(cfg.EnableEmail, false)), true},
		{"emailHost", cfg.EmailHost, true},
		{"emailPort", cfg.EmailPort, cfg.EmailPort != ""},
		{"emailTLS", cfg.EmailTLS, cfg.EmailTLS != ""},
		{"emailUser", cfg.EmailUser, cfg.EmailUser != ""},
		{"emailFrom", cfg.EmailFrom, cfg.EmailFrom != ""},
		func() kv { k, v, ok := secretPair("emailPassword", cfg.EmailPassword); return kv{k, v, ok} }(),

		{"enableBackup", boolStr(cfg.EnableBackup), true},
		{"backupEmailTo", cfg.BackupEmailTo, cfg.BackupEmailTo != ""},
		{"backupPrefix", cfg.BackupPrefix, true},
		{"backupInterval", cfg.BackupInterval, true},
		{"backupEncrypt", boolStr(cfg.BackupEncrypt), true},
		func() kv { k, v, ok := secretPair("backupPassword", cfg.BackupPassword); return kv{k, v, ok} }(),
		{"backupIncludeRSC", boolStr(BoolOr(cfg.BackupIncludeRSC, true)), true},

		{"enableCFDDNS", boolStr(cfg.EnableCFDDNS), true},
		{"cfDdnsZoneId", cfg.CFDDNSZoneID, cfg.CFDDNSZoneID != ""},
		func() kv { k, v, ok := secretPair("cfDdnsToken", cfg.CFDDNSToken); return kv{k, v, ok} }(),
		{"cfDdnsDomain", cfg.CFDDNSDomain, cfg.CFDDNSDomain != ""},
		{"cfDdnsRecordV4", boolStr(BoolOr(cfg.CFDDNSRecordV4, true)), true},
		{"cfDdnsRecordV6", boolStr(BoolOr(cfg.CFDDNSRecordV6, true)), true},
		{"cfDdnsEmailTo", cfg.CFDDNSMailTo, cfg.CFDDNSMailTo != ""},
		{"cfDdnsTitle", cfg.CFDDNSTitle, true},
		{"cfDdnsTTL", strconv.Itoa(cfg.CFDDNSTTL), true},
		{"cfDdnsProxied", boolStr(cfg.CFDDNSProxied), true},
		{"cfDdnsV4Interface", cfg.CFDDNSV4Interface, cfg.CFDDNSV4Interface != ""},
		{"cfDdnsV6Interface", cfg.CFDDNSV6Interface, cfg.CFDDNSV6Interface != ""},
		{"cfDdnsV4CacheList", cfg.CFDDNSV4CacheList, true},
		{"cfDdnsV6CacheList", cfg.CFDDNSV6CacheList, true},
		{"cfDdnsSyncPubIP", boolStr(BoolOr(cfg.CFDDNSSyncPubIP, true)), true},
		{"cfDdnsV4PubList", cfg.CFDDNSV4PubList, true},
		{"cfDdnsFastInterval", cfg.CFDDNSFastInterval, true},
		{"cfDdnsSyncInterval", cfg.CFDDNSSyncInterval, true},
		{"cfDdnsPppOnUp", boolStr(BoolOr(cfg.CFDDNSPPPOnUp, true)), true},

		{"enableLanRoutes", boolStr(cfg.EnableLanRoutes), true},
		{"lanRouteOptionName", cfg.LanRouteOptionName, true},
		{"lanRoutes", formatLanRoutesConfig(cfg.LanRoutes), len(cfg.LanRoutes) > 0},
		{"staticRoutes", formatStaticRoutesConfig(cfg.StaticRoutes), len(cfg.StaticRoutes) > 0},
	}

	if strings.TrimSpace(orig) == "" {
		var b strings.Builder
		b.WriteString("# ros-setup config file\n")
		for _, item := range ordered {
			if !item.emit {
				continue
			}
			fmt.Fprintf(&b, "%s=%s\n", item.key, item.val)
		}
		return b.String()
	}

	valueMap := make(map[string]kv, len(ordered))
	seen := make(map[string]bool, len(ordered))
	for _, item := range ordered {
		valueMap[item.key] = item
	}

	lines := strings.Split(strings.ReplaceAll(orig, "\r\n", "\n"), "\n")
	var out []string
	inMappings := false
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if inMappings {
			out = append(out, line)
			if strings.Contains(trimmed, ")") {
				inMappings = false
			}
			continue
		}
		if strings.HasPrefix(trimmed, "mappings=(") || strings.HasPrefix(trimmed, "mappings =(") || strings.HasPrefix(trimmed, "mappings = (") {
			out = append(out, line)
			if !strings.Contains(trimmed, ")") {
				inMappings = true
			}
			continue
		}
		if trimmed != "" && !strings.HasPrefix(trimmed, "#") {
			if eq := strings.IndexByte(trimmed, '='); eq > 0 {
				k := strings.TrimSpace(trimmed[:eq])
				if item, ok := valueMap[k]; ok {
					seen[k] = true
					if item.emit {
						out = append(out, fmt.Sprintf("%s=%s", k, item.val))
					} else {
						out = append(out, "# "+k+"=")
					}
					continue
				}
			}
		}
		out = append(out, line)
	}

	var missing []string
	for _, item := range ordered {
		if !seen[item.key] && item.emit {
			missing = append(missing, fmt.Sprintf("%s=%s", item.key, item.val))
		}
	}
	if len(missing) > 0 {
		if len(out) > 0 && strings.TrimSpace(out[len(out)-1]) != "" {
			out = append(out, "")
		}
		out = append(out, "# --- ros-setup ---" )
		out = append(out, missing...)
	}

	res := strings.Join(out, "\n")
	if !strings.HasSuffix(res, "\n") {
		res += "\n"
	}
	return res
}

func formatLanRoutesConfig(routes []LanRouteConfig) string {
	if len(routes) == 0 {
		return ""
	}
	boolStr := func(p *bool) string {
		if BoolOr(p, true) {
			return "true"
		}
		return "false"
	}
	parts := make([]string, 0, len(routes))
	for _, r := range routes {
		parts = append(parts, strings.Join([]string{
			strings.TrimSpace(r.DstAddress),
			strings.TrimSpace(r.Gateway),
			strings.TrimSpace(r.Comment),
			boolStr(r.Option121),
			boolStr(r.RawNotrack),
			boolStr(r.StaticRoute),
		}, "|"))
	}
	return strings.Join(parts, ",")
}

func formatStaticRoutesConfig(routes []StaticRouteConfig) string {
	if len(routes) == 0 {
		return ""
	}
	parts := make([]string, 0, len(routes))
	for _, sr := range routes {
		dist := ""
		if sr.Distance > 0 {
			dist = strconv.Itoa(sr.Distance)
		}
		parts = append(parts, strings.Join([]string{
			strings.TrimSpace(sr.DstAddress),
			strings.TrimSpace(sr.Gateway),
			strings.TrimSpace(sr.RoutingTable),
			dist,
			strings.TrimSpace(sr.CheckGateway),
			strings.TrimSpace(sr.Comment),
		}, "|"))
	}
	return strings.Join(parts, ",")
}
