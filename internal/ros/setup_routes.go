package ros

import (
	"encoding/hex"
	"fmt"
	"net/netip"
	"strings"
)

// EncodeDHCPOption121 encodes RFC 3442 classless static routes into a RouterOS 0x... hex string.
// It prepends the default route (0.0.0.0/0 -> defaultGW) so DHCP clients that honor Option 121
// keep their default gateway intact.
func EncodeDHCPOption121(defaultGW string, routes []LanRouteConfig) (string, error) {
	gwAddr, err := parseIPv4Addr("默认网关", defaultGW)
	if err != nil {
		return "", err
	}

	var buf []byte
	buf = append(buf, 0)
	gw4 := gwAddr.As4()
	buf = append(buf, gw4[:]...)

	for i, r := range routes {
		if !BoolOr(r.Option121, true) {
			continue
		}
		pfx, err := parseIPv4Prefix(fmt.Sprintf("第 %d 条旁路路由目标网段", i+1), r.DstAddress)
		if err != nil {
			return "", err
		}
		nextHop, err := parseIPv4Addr(fmt.Sprintf("第 %d 条旁路路由下一跳", i+1), r.Gateway)
		if err != nil {
			return "", err
		}
		bits := pfx.Bits()
		octets := (bits + 7) / 8
		masked4 := pfx.Masked().Addr().As4()
		nh4 := nextHop.As4()
		buf = append(buf, byte(bits))
		buf = append(buf, masked4[:octets]...)
		buf = append(buf, nh4[:]...)
	}

	return "0x" + hex.EncodeToString(buf), nil
}

func parseIPv4Addr(label, raw string) (netip.Addr, error) {
	s := strings.TrimSpace(raw)
	addr, err := netip.ParseAddr(s)
	if err != nil || !addr.Is4() {
		return netip.Addr{}, fmt.Errorf("%s 必须是合法的 IPv4 地址: %q", label, raw)
	}
	return addr, nil
}

func parseIPv4Prefix(label, raw string) (netip.Prefix, error) {
	s := strings.TrimSpace(raw)
	pfx, err := netip.ParsePrefix(s)
	if err != nil || !pfx.Addr().Is4() {
		return netip.Prefix{}, fmt.Errorf("%s 必须是合法的 IPv4 CIDR 网段 (如 10.2.0.0/16): %q", label, raw)
	}
	return pfx, nil
}

func validateModemAccess(cfg SetupConfig) (addrCIDR string, networkCIDR string, err error) {
	raw := strings.TrimSpace(cfg.ModemInterfaceIP)
	if raw == "" {
		raw = "192.168.1.2/24"
	}
	pfx, err := netip.ParsePrefix(raw)
	if err != nil || !pfx.Addr().Is4() {
		return "", "", fmt.Errorf("光猫管理接口 IP 必须是合法的 IPv4 CIDR (如 192.168.1.2/24): %q", raw)
	}
	bits := pfx.Bits()
	if bits < 1 || bits > 30 {
		return "", "", fmt.Errorf("光猫管理接口掩码长度需在 /1 到 /30 之间: %q", raw)
	}
	masked := pfx.Masked()
	if pfx.Addr() == masked.Addr() {
		return "", "", fmt.Errorf("光猫管理接口 IP 不能是网段地址: %q", raw)
	}
	// Check broadcast address for /1../30
	b4 := masked.Addr().As4()
	netInt := uint32(b4[0])<<24 | uint32(b4[1])<<16 | uint32(b4[2])<<8 | uint32(b4[3])
	bcastInt := netInt | (^uint32(0) >> bits)
	a4 := pfx.Addr().As4()
	addrInt := uint32(a4[0])<<24 | uint32(a4[1])<<16 | uint32(a4[2])<<8 | uint32(a4[3])
	if addrInt == bcastInt {
		return "", "", fmt.Errorf("光猫管理接口 IP 不能是广播地址: %q", raw)
	}

	if lanPfx, lanErr := netip.ParsePrefix(strings.TrimSpace(cfg.Subnet)); lanErr == nil && lanPfx.Addr().Is4() {
		if lanPfx.Masked().Overlaps(masked) {
			return "", "", fmt.Errorf("光猫网段 %s 不能与内网网段 %s 重叠", masked.String(), lanPfx.Masked().String())
		}
	}

	return fmt.Sprintf("%s/%d", pfx.Addr().String(), bits), masked.String(), nil
}

func buildModemAccessBlock(cfg SetupConfig, idempotent bool) (string, error) {
	if !cfg.EnableModemAccess || cfg.WanMode == WanModeDHCP {
		if idempotent {
			return `/ip address remove [find comment="modem mgmt"]` + "\n" +
				`/ip firewall nat remove [find chain=srcnat action=masquerade comment="modem mgmt masquerade"]` + "\n", nil
		}
		return "", nil
	}
	addrCIDR, netCIDR, err := validateModemAccess(cfg)
	if err != nil {
		return "", err
	}
	qWanEth, err := QuoteROS(effectiveWanEthName(cfg))
	if err != nil {
		return "", err
	}
	var b strings.Builder
	if idempotent {
		fmt.Fprintf(&b, `{
  :local m [/ip address find comment="modem mgmt"]
  :if ([:len $m] = 0) do={
    /ip address add address=%s interface=%s comment="modem mgmt"
  } else={
    /ip address set ($m->0) address=%s interface=%s disabled=no
    :if ([:len $m] > 1) do={ :for i from=1 to=([:len $m] - 1) do={ /ip address remove ($m->$i) } }
  }
}
`, addrCIDR, qWanEth, addrCIDR, qWanEth)
		b.WriteString(`/ip firewall nat remove [find chain=srcnat action=masquerade comment="modem mgmt masquerade"]` + "\n")
		fmt.Fprintf(&b, "/ip firewall nat add chain=srcnat action=masquerade out-interface=%s dst-address=%s comment=\"modem mgmt masquerade\"\n", qWanEth, netCIDR)
		return b.String(), nil
	}
	fmt.Fprintf(&b, "/ip address add address=%s interface=%s comment=\"modem mgmt\"\n", addrCIDR, qWanEth)
	fmt.Fprintf(&b, "/ip firewall nat add chain=srcnat action=masquerade out-interface=%s dst-address=%s comment=\"modem mgmt masquerade\"\n", qWanEth, netCIDR)
	return b.String(), nil
}

// buildLanRoutesResyncBlock rebuilds bypass routes after a LAN change, because Option 121 embeds the
// default gateway and raw notrack matches the LAN subnet. It only runs on routers that already have them.
func buildLanRoutesResyncBlock(cfg SetupConfig, netCalc NetworkCalc) (string, error) {
	if len(cfg.LanRoutes) == 0 {
		return "", nil
	}
	block, err := buildLanRoutesBlock(cfg, netCalc, true)
	if err != nil {
		return "", err
	}
	qOptName, err := QuoteROS(cfg.LanRouteOptionName)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf(`:if ([:len [/ip dhcp-server option find name=%s]] > 0 || [:len [/ip firewall raw find comment~"^ros-setup: raw-notrack"]] > 0 || [:len [/ip route find dynamic=no comment~"^ros-setup: lan-route"]] > 0) do={
%s}
`, qOptName, block), nil
}

func buildLanRoutesBlock(cfg SetupConfig, netCalc NetworkCalc, idempotent bool) (string, error) {
	if len(cfg.LanRoutes) == 0 && len(cfg.StaticRoutes) == 0 {
		return "", nil
	}

	qBrName, err := QuoteROS(cfg.BrName)
	if err != nil {
		return "", err
	}
	optName := strings.TrimSpace(cfg.LanRouteOptionName)
	if optName == "" {
		optName = "opt121-lan-routes"
	}
	qOptName, err := QuoteROS(optName)
	if err != nil {
		return "", err
	}

	var b strings.Builder
	var opt121Routes []LanRouteConfig

	if idempotent {
		b.WriteString(`/ip route remove [find dynamic=no comment~"^ros-setup: (lan-route|static-route)"]` + "\n")
		b.WriteString(`/ip firewall raw remove [find comment~"^ros-setup: raw-notrack"]` + "\n")
	}

	for i, r := range cfg.LanRoutes {
		pfx, err := parseIPv4Prefix(fmt.Sprintf("第 %d 条旁路路由目标网段", i+1), r.DstAddress)
		if err != nil {
			return "", err
		}
		gw, err := parseIPv4Addr(fmt.Sprintf("第 %d 条旁路路由下一跳", i+1), r.Gateway)
		if err != nil {
			return "", err
		}
		dstCIDR := pfx.Masked().String()
		gwStr := gw.String()
		var comment string
		if rawUserComment := strings.TrimSpace(r.Comment); rawUserComment != "" {
			comment = fmt.Sprintf("ros-setup: lan-route %s", rawUserComment)
		} else {
			comment = fmt.Sprintf("ros-setup: lan-route %s via %s", dstCIDR, gwStr)
		}

		if BoolOr(r.StaticRoute, true) {
			qComment, err := QuoteROS(comment)
			if err != nil {
				return "", err
			}
			if idempotent {
				fmt.Fprintf(&b, "/ip route remove [find dynamic=no dst-address=%q routing-table=\"main\"]\n", dstCIDR)
			}
			fmt.Fprintf(&b, "/ip route add dst-address=%s gateway=%s routing-table=\"main\" comment=%s\n", dstCIDR, gwStr, qComment)
		}

		if BoolOr(r.RawNotrack, true) {
			var rawComment string
			if strings.TrimSpace(r.Comment) != "" {
				rawComment = fmt.Sprintf("ros-setup: raw-notrack %s (%s)", dstCIDR, strings.TrimSpace(r.Comment))
			} else {
				rawComment = fmt.Sprintf("ros-setup: raw-notrack %s", dstCIDR)
			}
			qRawComment, err := QuoteROS(rawComment)
			if err != nil {
				return "", err
			}
			if idempotent {
				fmt.Fprintf(&b, "/ip firewall raw remove [find chain=prerouting action=notrack in-interface=%s src-address=%q dst-address=%q]\n",
					qBrName, netCalc.DHCPNetwork, dstCIDR)
			}
			fmt.Fprintf(&b, "/ip firewall raw add action=notrack chain=prerouting in-interface=%s src-address=%s dst-address=%s comment=%s\n",
				qBrName, netCalc.DHCPNetwork, dstCIDR, qRawComment)
		}

		if BoolOr(r.Option121, true) {
			opt121Routes = append(opt121Routes, LanRouteConfig{
				DstAddress: dstCIDR,
				Gateway:    gwStr,
				Option121:  BoolPtr(true),
			})
		}
	}

	if len(opt121Routes) > 0 {
		hexVal, err := EncodeDHCPOption121(netCalc.Gateway, opt121Routes)
		if err != nil {
			return "", err
		}
		fmt.Fprintf(&b, `{
  :local optItems [/ip dhcp-server option find name=%s]
  :if ([:len $optItems] = 0) do={
    /ip dhcp-server option add code=121 name=%s value=%s
  } else={
    /ip dhcp-server option set ($optItems->0) code=121 value=%s
  }
}
`, qOptName, qOptName, hexVal, hexVal)
		fmt.Fprintf(&b, "/ip dhcp-server network set [find address=%q] dhcp-option=%s\n", netCalc.DHCPNetwork, qOptName)
	} else if idempotent {
		fmt.Fprintf(&b, "{ :if ([:len [/ip dhcp-server option find name=%s]] > 0) do={ /ip dhcp-server network set [find address=%q dhcp-option=%s] dhcp-option=\"\"; /ip dhcp-server option remove [find name=%s] } }\n", qOptName, netCalc.DHCPNetwork, qOptName, qOptName)
	}

	for i, sr := range cfg.StaticRoutes {
		pfx, err := parseIPv4Prefix(fmt.Sprintf("第 %d 条静态路由目标网段", i+1), sr.DstAddress)
		if err != nil {
			return "", err
		}
		gw, err := parseIPv4Addr(fmt.Sprintf("第 %d 条静态路由网关", i+1), sr.Gateway)
		if err != nil {
			return "", err
		}
		dstCIDR := pfx.Masked().String()
		gwStr := gw.String()
		table := strings.TrimSpace(sr.RoutingTable)
		if table == "" {
			table = "main"
		}
		qTable, err := QuoteROS(table)
		if err != nil {
			return "", err
		}

		checkGW := strings.ToLower(strings.TrimSpace(sr.CheckGateway))
		if checkGW != "" && checkGW != "ping" && checkGW != "arp" {
			return "", fmt.Errorf("第 %d 条静态路由 checkGateway 仅支持 ping、arp 或留空: %q", i+1, sr.CheckGateway)
		}
		if sr.Distance < 0 || sr.Distance > 255 {
			return "", fmt.Errorf("第 %d 条静态路由 distance 必须在 0-255 之间: %d", i+1, sr.Distance)
		}

		if idempotent {
			fmt.Fprintf(&b, "/ip route remove [find dynamic=no dst-address=%q gateway=%q routing-table=%s]\n", dstCIDR, gwStr, qTable)
		}
		if table != "main" {
			fmt.Fprintf(&b, "{ :if ([:len [/routing table find name=%s]] = 0) do={ /routing table add name=%s fib } }\n", qTable, qTable)
		}

		var args []string
		args = append(args, fmt.Sprintf("dst-address=%s", dstCIDR))
		args = append(args, fmt.Sprintf("gateway=%s", gwStr))
		args = append(args, fmt.Sprintf("routing-table=%s", qTable))
		if sr.Distance > 0 {
			args = append(args, fmt.Sprintf("distance=%d", sr.Distance))
		}
		if checkGW != "" {
			args = append(args, fmt.Sprintf("check-gateway=%s", checkGW))
		}
		comment := strings.TrimSpace(sr.Comment)
		if comment != "" {
			comment = fmt.Sprintf("ros-setup: static-route %s", comment)
		} else {
			comment = fmt.Sprintf("ros-setup: static-route %s via %s", dstCIDR, gwStr)
		}
		qc, err := QuoteROS(comment)
		if err != nil {
			return "", err
		}
		args = append(args, fmt.Sprintf("comment=%s", qc))
		fmt.Fprintf(&b, "/ip route add %s\n", strings.Join(args, " "))
	}

	return b.String(), nil
}
