package ros

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"fmt"
	"net/netip"
	"strings"
)

func ipv4ToUint32(addr netip.Addr) uint32 {
	b4 := addr.As4()
	return binary.BigEndian.Uint32(b4[:])
}

// applyCustomNetworkOverrides validates optional routerIP, dhcpGateway, and DHCP pool start/end overrides.
func applyCustomNetworkOverrides(netCalc NetworkCalc, routerIPRaw, dhcpGwRaw, startRaw, endRaw string) (NetworkCalc, error) {
	pfx, err := netip.ParsePrefix(netCalc.DHCPNetwork)
	if err != nil || !pfx.Addr().Is4() {
		return NetworkCalc{}, fmt.Errorf("无效的内网网段: %q", netCalc.DHCPNetwork)
	}
	hostMinAddr, err := netip.ParseAddr(netCalc.HostMin)
	if err != nil || !hostMinAddr.Is4() {
		return NetworkCalc{}, fmt.Errorf("无效的最小主机地址: %q", netCalc.HostMin)
	}
	hostMaxAddr, err := netip.ParseAddr(netCalc.HostMax)
	if err != nil || !hostMaxAddr.Is4() {
		return NetworkCalc{}, fmt.Errorf("无效的最大主机地址: %q", netCalc.HostMax)
	}
	hostMinInt := ipv4ToUint32(hostMinAddr)
	hostMaxInt := ipv4ToUint32(hostMaxAddr)

	parseUsable := func(label, raw string) (netip.Addr, uint32, error) {
		addr, err := netip.ParseAddr(strings.TrimSpace(raw))
		if err != nil || !addr.Is4() {
			return netip.Addr{}, 0, fmt.Errorf("无效的%s: %q", label, raw)
		}
		if !pfx.Contains(addr) {
			return netip.Addr{}, 0, fmt.Errorf("%s (%s) 必须位于网段 %s 内", label, addr, netCalc.DHCPNetwork)
		}
		v := ipv4ToUint32(addr)
		if v < hostMinInt || v > hostMaxInt {
			return netip.Addr{}, 0, fmt.Errorf("%s (%s) 不能是网络地址或广播地址", label, addr)
		}
		return addr, v, nil
	}

	routerAddr := hostMinAddr
	routerInt := hostMinInt
	if strings.TrimSpace(routerIPRaw) != "" {
		routerAddr, routerInt, err = parseUsable("路由器管理 IP", routerIPRaw)
		if err != nil {
			return NetworkCalc{}, err
		}
	}
	netCalc.AdminIP = fmt.Sprintf("%s/%d", routerAddr, netCalc.NetmaskPrefix)

	gwAddr := routerAddr
	gwInt := routerInt
	if strings.TrimSpace(dhcpGwRaw) != "" {
		gwAddr, gwInt, err = parseUsable("默认网关", dhcpGwRaw)
		if err != nil {
			return NetworkCalc{}, err
		}
	}
	netCalc.Gateway = gwAddr.String()

	startStr := strings.TrimSpace(startRaw)
	endStr := strings.TrimSpace(endRaw)
	if startStr == "" && endStr == "" {
		// Automatically pick the largest contiguous block avoiding routerIP (and gwIP if inside the ends).
		autoStart := hostMinInt
		autoEnd := hostMaxInt
		if routerInt == autoStart {
			autoStart++
		} else if routerInt == autoEnd {
			autoEnd--
		}
		if gwInt == autoStart {
			autoStart++
		} else if gwInt == autoEnd {
			autoEnd--
		}
		if autoStart > autoEnd {
			return NetworkCalc{}, fmt.Errorf("可用 DHCP 地址不足，请检查管理 IP 与网关设置")
		}
		netCalc.DHCPRange = fmt.Sprintf("%s-%s", uint32ToIPv4(autoStart), uint32ToIPv4(autoEnd))
		return netCalc, nil
	}
	if startStr == "" || endStr == "" {
		return NetworkCalc{}, fmt.Errorf("请同时填写 DHCP 地址池起始 IP 和结束 IP，或都留空使用自动范围")
	}

	startAddr, sInt, err := parseUsable("DHCP 起始 IP", startStr)
	if err != nil {
		return NetworkCalc{}, err
	}
	endAddr, eInt, err := parseUsable("DHCP 结束 IP", endStr)
	if err != nil {
		return NetworkCalc{}, err
	}
	if sInt > eInt {
		return NetworkCalc{}, fmt.Errorf("DHCP 起始 IP (%s) 不能大于结束 IP (%s)", startAddr, endAddr)
	}
	if sInt <= routerInt && routerInt <= eInt {
		return NetworkCalc{}, fmt.Errorf("DHCP 地址池范围不能包含路由器管理 IP (%s)", routerAddr)
	}
	if sInt <= gwInt && gwInt <= eInt {
		return NetworkCalc{}, fmt.Errorf("DHCP 地址池范围不能包含默认网关 (%s)", gwAddr)
	}
	netCalc.DHCPRange = fmt.Sprintf("%s-%s", startAddr, endAddr)
	return netCalc, nil
}

func buildTimeNTPBlock(cfg SetupConfig, cleanupExisting bool) (string, error) {
	tz := strings.TrimSpace(cfg.TimeZone)
	if tz == "" {
		tz = "Asia/Shanghai"
	}
	if strings.ContainsAny(tz, " \t\n\r\"") {
		return "", fmt.Errorf("无效的时区名称 timeZone: %q", tz)
	}
	qTZ, err := QuoteROS(tz)
	if err != nil {
		return "", err
	}

	var b strings.Builder
	fmt.Fprintf(&b, "/system clock set time-zone-name=%s\n", qTZ)

	if BoolOr(cfg.EnableNTP, true) {
		b.WriteString("/system ntp client set enabled=yes\n")
		if cleanupExisting {
			b.WriteString("/system ntp client servers remove [find dynamic=no]\n")
		}
		rawServers := strings.TrimSpace(cfg.NTPServers)
		if rawServers == "" {
			rawServers = "time.apple.com,time.windows.com"
		}
		count := 0
		for _, part := range strings.Split(rawServers, ",") {
			srv := strings.TrimSpace(part)
			if srv == "" {
				continue
			}
			qSrv, err := QuoteROS(srv)
			if err != nil {
				return "", err
			}
			fmt.Fprintf(&b, "/system ntp client servers add address=%s\n", qSrv)
			count++
		}
		if count == 0 {
			return "", fmt.Errorf("已开启 NTP 对时，请至少填写一个 NTP 服务器")
		}
	} else {
		b.WriteString("/system ntp client set enabled=no\n")
	}
	return b.String(), nil
}

func buildSSHParamsBlock(cfg SetupConfig, includeStrongCrypto bool) (string, error) {
	var parts []string
	if includeStrongCrypto {
		if BoolOr(cfg.SSHStrongCrypto, true) {
			parts = append(parts, "strong-crypto=yes")
		} else {
			parts = append(parts, "strong-crypto=no")
		}
	}
	hostKeyType := strings.ToLower(strings.TrimSpace(cfg.SSHHostKeyType))
	if hostKeyType != "" {
		if hostKeyType != "rsa" && hostKeyType != "ed25519" {
			return "", fmt.Errorf("sshHostKeyType 仅支持留空、rsa 或 ed25519: %q", cfg.SSHHostKeyType)
		}
		parts = append(parts, "host-key-type="+hostKeyType)
	}
	if cfg.SSHKnownHostsValidation != nil && rosVersionAtLeast(cfg.TargetROSVersion, ROSVersion725) {
		if *cfg.SSHKnownHostsValidation {
			parts = append(parts, "known-hosts-validation=yes")
		} else {
			parts = append(parts, "known-hosts-validation=no")
		}
	}
	if len(parts) == 0 {
		return "", nil
	}
	return "/ip ssh set " + strings.Join(parts, " ") + "\n", nil
}

// sshKeyLabelPrefix marks keys managed by this tool, like the comments on firewall rules and routes.
const sshKeyLabelPrefix = "ros-setup:"

// labelSSHKey rewrites the OpenSSH key comment to "ros-setup: <label>", preferring the configured label.
func labelSSHKey(pubKey, label string) string {
	fields := strings.Fields(pubKey)
	if len(fields) < 2 {
		return pubKey
	}
	if label = strings.TrimSpace(label); label == "" {
		label = strings.Join(fields[2:], " ")
	}
	label = strings.TrimSpace(strings.TrimPrefix(label, sshKeyLabelPrefix))
	return strings.TrimSpace(fields[0] + " " + fields[1] + " " + sshKeyLabelPrefix + " " + label)
}

// sshKeyFingerprint returns the OpenSSH style "SHA256:..." fingerprint, or "" when the key is not valid base64.
func sshKeyFingerprint(pubKey string) string {
	fields := strings.Fields(pubKey)
	if len(fields) < 2 {
		return ""
	}
	raw, err := base64.StdEncoding.DecodeString(fields[1])
	if err != nil {
		return ""
	}
	sum := sha256.Sum256(raw)
	return "SHA256:" + base64.RawStdEncoding.EncodeToString(sum[:])
}

func buildSSHKeyBlock(cfg SetupConfig, cleanupExisting bool) (string, error) {
	pubKey := strings.TrimSpace(cfg.SSHPublicKey)
	if pubKey == "" {
		return "", nil
	}
	if strings.ContainsAny(pubKey, "\n\r") {
		return "", fmt.Errorf("SSH 公钥不能包含换行符（请粘贴单行 OpenSSH 公钥）")
	}
	pubKey = labelSSHKey(pubKey, cfg.SSHKeyComment)
	qUser, err := QuoteROS(cfg.AdminUser)
	if err != nil {
		return "", err
	}
	qKey, err := QuoteROS(pubKey)
	if err != nil {
		return "", err
	}

	// RouterOS /user ssh-keys add rejects info= as an argument and extracts info from the OpenSSH key comment.
	add := fmt.Sprintf("/user ssh-keys add user=%s key=%s\n", qUser, qKey)
	if !cleanupExisting {
		return add, nil
	}

	// Collect this tool's keys and any copy of the same key, then remove them only after the new key is in
	// place, so a rejected key never leaves the user without access. Other keys of the user are kept.
	var b strings.Builder
	b.WriteString("{\n")
	fmt.Fprintf(&b, "  :local old [/user ssh-keys find user=%s info~\"^%s\"]\n", qUser, sshKeyLabelPrefix)
	if fp := sshKeyFingerprint(pubKey); fp != "" {
		fmt.Fprintf(&b, "  :do { :foreach k in=[/user ssh-keys find user=%s] do={ :if ([:pick [/user ssh-keys get $k fingerprint] 0 %d] = %q && [:typeof [:find $old $k]] = \"nil\") do={ :set old ($old, $k) } } } on-error={}\n", qUser, len(fp), fp)
	}
	b.WriteString("  " + add)
	b.WriteString("  :foreach k in=$old do={ /user ssh-keys remove $k }\n")
	b.WriteString("}\n")
	return b.String(), nil
}

func buildSSHBlock(cfg SetupConfig, cleanupExisting, includeStrongCrypto bool) (string, error) {
	params, err := buildSSHParamsBlock(cfg, includeStrongCrypto)
	if err != nil {
		return "", err
	}
	keys, err := buildSSHKeyBlock(cfg, cleanupExisting)
	if err != nil {
		return "", err
	}
	if params == "" && keys == "" {
		return "", fmt.Errorf("请至少填写 SSH 公钥或选择一项 SSH 参数")
	}
	return params + keys, nil
}

func buildLogFilterBlock(cfg SetupConfig) (string, error) {
	topics := strings.TrimSpace(cfg.LogFilterTopics)
	if topics == "" {
		topics = "info,!fetch"
	}
	if strings.ContainsAny(topics, " \t\n\r\"") {
		return "", fmt.Errorf("无效的日志 topics 规则: %q", topics)
	}
	// Rule *1 is the built-in "info" rule; fall back to it when an earlier run changed its topics away from info.
	return fmt.Sprintf(`{
  :local l [/system logging find action=memory topics~"^info"]
  :if ([:len $l] = 0) do={ :set l [/system logging find .id=*1 default=yes action=memory] }
  /system logging set $l topics=%s
}
`, topics), nil
}

func buildConntrackBlock(cfg SetupConfig) (string, error) {
	udpTimeout := strings.TrimSpace(cfg.ConntrackUDPTimeout)
	if udpTimeout == "" {
		udpTimeout = "10s"
	}
	if strings.ContainsAny(udpTimeout, " \t\n\r\"") {
		return "", fmt.Errorf("无效的 udp-timeout: %q", udpTimeout)
	}
	return fmt.Sprintf("/ip firewall connection tracking set udp-timeout=%s\n", udpTimeout), nil
}

type whitelistEntry struct {
	address string
	comment string
}

type mgmtWhitelistSpec struct {
	v4Entries []whitelistEntry
	v6Entries []whitelistEntry
}

func (w mgmtWhitelistSpec) hasEntries() bool {
	return len(w.v4Entries) > 0 || len(w.v6Entries) > 0
}

func (w mgmtWhitelistSpec) hasV4() bool {
	return len(w.v4Entries) > 0
}

func (w mgmtWhitelistSpec) hasV6() bool {
	return len(w.v6Entries) > 0
}

func splitWhitelistEntries(raw string) []whitelistEntry {
	var out []whitelistEntry
	normalized := strings.ReplaceAll(strings.ReplaceAll(raw, "\r\n", "\n"), ",", "\n")
	for _, line := range strings.Split(normalized, "\n") {
		item := strings.TrimSpace(line)
		if item == "" || strings.HasPrefix(item, "#") {
			continue
		}
		var addr, comment string
		if idx := strings.IndexByte(item, '|'); idx >= 0 {
			addr = strings.TrimSpace(item[:idx])
			comment = strings.TrimSpace(item[idx+1:])
		} else {
			fields := strings.Fields(item)
			addr = fields[0]
			if len(fields) > 1 {
				comment = strings.Join(fields[1:], " ")
			}
		}
		if addr != "" {
			out = append(out, whitelistEntry{address: addr, comment: comment})
		}
	}
	return out
}

func appendAddressListEntries(b *strings.Builder, cmdPrefix, listName string, entries []whitelistEntry, extraSuffix string) error {
	for _, e := range entries {
		if e.comment != "" {
			qComment, err := QuoteROS(e.comment)
			if err != nil {
				return err
			}
			fmt.Fprintf(b, "%s add address=%s list=%s comment=%s%s\n", cmdPrefix, e.address, listName, qComment, extraSuffix)
		} else {
			fmt.Fprintf(b, "%s add address=%s list=%s%s\n", cmdPrefix, e.address, listName, extraSuffix)
		}
	}
	return nil
}

func parseUPnPWhitelist(raw string) ([]whitelistEntry, error) {
	entries := splitWhitelistEntries(raw)
	for _, e := range entries {
		if _, err := netip.ParseAddr(e.address); err != nil {
			if _, errPfx := netip.ParsePrefix(e.address); errPfx != nil {
				return nil, fmt.Errorf("无效的 UPnP 白名单地址 %q（示例: 10.1.1.29 或 10.1.1.29/32）", e.address)
			}
		}
	}
	return entries, nil
}

func isValidWhitelistDomain(s string) bool {
	if len(s) == 0 || len(s) > 253 || !strings.ContainsRune(s, '.') {
		return false
	}
	if strings.HasPrefix(s, ".") || strings.HasSuffix(s, ".") {
		return false
	}
	labels := strings.Split(s, ".")
	allDigits := true
	for _, lbl := range labels {
		if len(lbl) == 0 || len(lbl) > 63 {
			return false
		}
		if lbl[0] == '-' || lbl[len(lbl)-1] == '-' {
			return false
		}
		for i := 0; i < len(lbl); i++ {
			c := lbl[i]
			if c < '0' || c > '9' {
				allDigits = false
			}
			if !((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-') {
				return false
			}
		}
	}
	// Reject malformed dotted-numeric IPv4 like "1.2.3.999".
	if allDigits {
		return false
	}
	return true
}

func parseMgmtWhitelist(raw string) (mgmtWhitelistSpec, error) {
	var spec mgmtWhitelistSpec
	for _, e := range splitWhitelistEntries(raw) {
		if addr, err := netip.ParseAddr(e.address); err == nil {
			normalized := whitelistEntry{address: addr.String(), comment: e.comment}
			if addr.Is4() {
				spec.v4Entries = append(spec.v4Entries, normalized)
			} else {
				spec.v6Entries = append(spec.v6Entries, normalized)
			}
			continue
		}
		if pfx, err := netip.ParsePrefix(e.address); err == nil {
			normalized := whitelistEntry{address: pfx.String(), comment: e.comment}
			if pfx.Addr().Is4() {
				spec.v4Entries = append(spec.v4Entries, normalized)
			} else {
				spec.v6Entries = append(spec.v6Entries, normalized)
			}
			continue
		}
		if isValidWhitelistDomain(e.address) {
			spec.v4Entries = append(spec.v4Entries, e)
			spec.v6Entries = append(spec.v6Entries, e)
			continue
		}
		return mgmtWhitelistSpec{}, fmt.Errorf("无效的管理白名单地址 %q（支持 IPv4/IPv6、CIDR 或域名，例如 1.2.3.4/32、240e::/48、ddns.example.com）", e.address)
	}
	return spec, nil
}

func buildUPnPBlock(cfg SetupConfig, cleanupExisting bool) (string, error) {
	qBrName, err := QuoteROS(cfg.BrName)
	if err != nil {
		return "", err
	}
	qWanOut, err := QuoteROS(effectiveWanOutInterface(cfg))
	if err != nil {
		return "", err
	}
	entries, err := parseUPnPWhitelist(cfg.UPnPWhitelist)
	if err != nil {
		return "", err
	}

	allowDisableExt := "yes"
	if !BoolOr(cfg.UPnPAllowDisableExt, true) {
		allowDisableExt = "no"
	}

	var b strings.Builder
	if cleanupExisting {
		b.WriteString("/ip upnp interfaces remove [find]\n")
		b.WriteString(`/ip firewall address-list remove [find list=upnplist dynamic=no]` + "\n")
	}
	fmt.Fprintf(&b, "/ip upnp set enabled=yes allow-disable-external-interface=%s\n", allowDisableExt)
	fmt.Fprintf(&b, "/ip upnp interfaces add interface=%s type=internal\n", qBrName)
	fmt.Fprintf(&b, "/ip upnp interfaces add interface=%s type=external\n", qWanOut)
	if err := appendAddressListEntries(&b, "/ip firewall address-list", "upnplist", entries, ""); err != nil {
		return "", err
	}
	return b.String(), nil
}
