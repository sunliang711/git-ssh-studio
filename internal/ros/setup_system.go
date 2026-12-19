package ros

import (
	"encoding/binary"
	"fmt"
	"net/netip"
	"strings"
)

func ipv4ToUint32(addr netip.Addr) uint32 {
	b4 := addr.As4()
	return binary.BigEndian.Uint32(b4[:])
}

// applyCustomDHCPRange validates and applies optional DHCP pool start/end overrides to netCalc.
func applyCustomDHCPRange(netCalc NetworkCalc, startRaw, endRaw string) (NetworkCalc, error) {
	startStr := strings.TrimSpace(startRaw)
	endStr := strings.TrimSpace(endRaw)
	if startStr == "" && endStr == "" {
		return netCalc, nil
	}
	if startStr == "" || endStr == "" {
		return NetworkCalc{}, fmt.Errorf("请同时填写 DHCP 地址池起始 IP 和结束 IP，或都留空使用自动范围")
	}
	pfx, err := netip.ParsePrefix(netCalc.DHCPNetwork)
	if err != nil || !pfx.Addr().Is4() {
		return NetworkCalc{}, fmt.Errorf("无效的内网网段: %q", netCalc.DHCPNetwork)
	}
	startAddr, err := netip.ParseAddr(startStr)
	if err != nil || !startAddr.Is4() {
		return NetworkCalc{}, fmt.Errorf("无效的 DHCP 起始 IP: %q", startRaw)
	}
	endAddr, err := netip.ParseAddr(endStr)
	if err != nil || !endAddr.Is4() {
		return NetworkCalc{}, fmt.Errorf("无效的 DHCP 结束 IP: %q", endRaw)
	}
	gwAddr, err := netip.ParseAddr(netCalc.Gateway)
	if err != nil || !gwAddr.Is4() {
		return NetworkCalc{}, fmt.Errorf("无效的网关地址: %q", netCalc.Gateway)
	}
	hostMaxAddr, err := netip.ParseAddr(netCalc.HostMax)
	if err != nil || !hostMaxAddr.Is4() {
		return NetworkCalc{}, fmt.Errorf("无效的最大主机地址: %q", netCalc.HostMax)
	}
	if !pfx.Contains(startAddr) || !pfx.Contains(endAddr) {
		return NetworkCalc{}, fmt.Errorf("DHCP 地址池范围 %s-%s 必须位于网段 %s 内", startAddr, endAddr, netCalc.DHCPNetwork)
	}
	sInt := ipv4ToUint32(startAddr)
	eInt := ipv4ToUint32(endAddr)
	minInt := ipv4ToUint32(gwAddr) + 1
	maxInt := ipv4ToUint32(hostMaxAddr)
	if sInt < minInt || sInt > maxInt || eInt < minInt || eInt > maxInt {
		return NetworkCalc{}, fmt.Errorf("DHCP 地址池范围不能包含网关 (%s) 或广播/网络地址", netCalc.Gateway)
	}
	if sInt > eInt {
		return NetworkCalc{}, fmt.Errorf("DHCP 起始 IP (%s) 不能大于结束 IP (%s)", startAddr, endAddr)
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
			b.WriteString("/system ntp client servers remove [find]\n")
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

func buildSSHParamsBlock(cfg SetupConfig) (string, error) {
	var parts []string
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

func buildSSHKeyBlock(cfg SetupConfig, cleanupExisting bool) (string, error) {
	pubKey := strings.TrimSpace(cfg.SSHPublicKey)
	if pubKey == "" {
		return "", nil
	}
	if strings.ContainsAny(pubKey, "\n\r") {
		return "", fmt.Errorf("SSH 公钥不能包含换行符（请粘贴单行 OpenSSH 公钥）")
	}
	comment := strings.TrimSpace(cfg.SSHKeyComment)
	if comment != "" {
		fields := strings.Fields(pubKey)
		if len(fields) >= 2 {
			pubKey = fields[0] + " " + fields[1] + " " + comment
		}
	}
	qUser, err := QuoteROS(cfg.AdminUser)
	if err != nil {
		return "", err
	}
	qKey, err := QuoteROS(pubKey)
	if err != nil {
		return "", err
	}

	var b strings.Builder
	if cleanupExisting {
		if comment != "" {
			qInfo, err := QuoteROS(comment)
			if err != nil {
				return "", err
			}
			fmt.Fprintf(&b, "/user ssh-keys remove [find user=%s info=%s]\n", qUser, qInfo)
		} else {
			fmt.Fprintf(&b, "/user ssh-keys remove [find user=%s]\n", qUser)
		}
	}
	// RouterOS /user ssh-keys add rejects info= as an argument and extracts info from the OpenSSH key comment.
	fmt.Fprintf(&b, "/user ssh-keys add user=%s key=%s\n", qUser, qKey)
	return b.String(), nil
}

func buildSSHBlock(cfg SetupConfig, cleanupExisting bool) (string, error) {
	params, err := buildSSHParamsBlock(cfg)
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
	return fmt.Sprintf("/system logging set [find action=memory topics~\"^info\"] topics=%s\n", topics), nil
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

type upnpEntry struct {
	address string
	comment string
}

func parseUPnPWhitelist(raw string) ([]upnpEntry, error) {
	var out []upnpEntry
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
		if _, err := netip.ParseAddr(addr); err != nil {
			if _, errPfx := netip.ParsePrefix(addr); errPfx != nil {
				return nil, fmt.Errorf("无效的 UPnP 白名单地址 %q（示例: 10.1.1.29 或 10.1.1.29/32）", addr)
			}
		}
		out = append(out, upnpEntry{address: addr, comment: comment})
	}
	return out, nil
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
		b.WriteString(`/ip firewall address-list remove [find list=upnplist]` + "\n")
	}
	fmt.Fprintf(&b, "/ip upnp set enabled=yes allow-disable-external-interface=%s\n", allowDisableExt)
	fmt.Fprintf(&b, "/ip upnp interfaces add interface=%s type=internal\n", qBrName)
	fmt.Fprintf(&b, "/ip upnp interfaces add interface=%s type=external\n", qWanOut)
	for _, e := range entries {
		if e.comment != "" {
			qComment, err := QuoteROS(e.comment)
			if err != nil {
				return "", err
			}
			fmt.Fprintf(&b, "/ip firewall address-list add address=%s list=upnplist comment=%s\n", e.address, qComment)
		} else {
			fmt.Fprintf(&b, "/ip firewall address-list add address=%s list=upnplist\n", e.address)
		}
	}
	return b.String(), nil
}
