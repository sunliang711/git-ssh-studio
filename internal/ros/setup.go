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

subnet=10.1.0.0/24
dnsServer=223.5.5.5,114.114.114.114

sshPort=20000
wwwPort=8000
winboxPort=8291

adminUser=userxx1
# adminUserPassword=

pppoeUser=
# pppoePassword=

emailHost=smtp.163.com
# emailUser=
# emailPassword=

brName=br-lan
poolName=dhcpPool1
pppoeName=pppoe-out1
`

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

// WithSetupDefaults fills empty SetupConfig fields with ros-setup.sh defaults.
func WithSetupDefaults(cfg SetupConfig) SetupConfig {
	def := func(val, fallback string) string {
		if strings.TrimSpace(val) == "" {
			return fallback
		}
		return strings.TrimSpace(val)
	}
	cfg.Subnet = def(cfg.Subnet, "10.1.0.0/24")
	cfg.DNSServer = def(cfg.DNSServer, "223.5.5.5,114.114.114.114")
	cfg.SSHPort = def(cfg.SSHPort, "20000")
	cfg.WWWPort = def(cfg.WWWPort, "8000")
	cfg.WinboxPort = def(cfg.WinboxPort, "8291")
	cfg.AdminUser = def(cfg.AdminUser, "userxx1")
	cfg.EmailHost = def(cfg.EmailHost, "smtp.163.com")
	cfg.BrName = def(cfg.BrName, "br-lan")
	cfg.PoolName = def(cfg.PoolName, "dhcpPool1")
	cfg.PPPoEName = def(cfg.PPPoEName, "pppoe-out1")
	return cfg
}

// GenerateSetup builds the RouterOS initialization script (setup.rsc) equivalent to ros-setup.sh.
func GenerateSetup(cfg SetupConfig) (*SetupResult, error) {
	cfg = WithSetupDefaults(cfg)

	if cfg.AdminUserPassword == "" {
		return nil, fmt.Errorf("缺少必填项: adminUserPassword")
	}
	if cfg.PPPoEUser == "" {
		return nil, fmt.Errorf("缺少必填项: pppoeUser")
	}
	if cfg.PPPoEPassword == "" {
		return nil, fmt.Errorf("缺少必填项: pppoePassword")
	}
	for _, p := range []struct {
		name string
		val  string
	}{
		{"sshPort", cfg.SSHPort},
		{"wwwPort", cfg.WWWPort},
		{"winboxPort", cfg.WinboxPort},
	} {
		n, err := strconv.Atoi(p.val)
		if err != nil || n < 1 || n > 65535 {
			return nil, fmt.Errorf("%s 必须是 1-65535 之间的端口号: %q", p.name, p.val)
		}
	}

	netCalc, err := CalculateNetwork(cfg.Subnet)
	if err != nil {
		return nil, err
	}

	qBrName, err := QuoteROS(cfg.BrName)
	if err != nil {
		return nil, err
	}
	qPoolName, err := QuoteROS(cfg.PoolName)
	if err != nil {
		return nil, err
	}
	qWanName, err := QuoteROS("ether1.wan")
	if err != nil {
		return nil, err
	}
	qPPPoEUser, err := QuoteROS(cfg.PPPoEUser)
	if err != nil {
		return nil, err
	}
	qPPPoEPassword, err := QuoteROS(cfg.PPPoEPassword)
	if err != nil {
		return nil, err
	}
	qPPPoEName, err := QuoteROS(cfg.PPPoEName)
	if err != nil {
		return nil, err
	}
	qAdminUser, err := QuoteROS(cfg.AdminUser)
	if err != nil {
		return nil, err
	}
	qAdminPass, err := QuoteROS(cfg.AdminUserPassword)
	if err != nil {
		return nil, err
	}

	var b strings.Builder
	b.WriteString(":global setup do={\n")

	// setupInterface
	b.WriteString(`  :global renameEthernetPort do={

    # 设置wan口使用几号口
    :local wanPort 1
    :local portNum 0

    :foreach i in=[/interface ethernet find] do={
      :local oldName [/interface ethernet get $i name]
      :set portNum ($portNum + 1)

      # 提取端口号（假设格式为 etherX）
      :if ($portNum = $wanPort) do={
        /interface ethernet set $i name="$oldName.wan"
        :log info "Set $oldName to WAN"
      } else={
        /interface ethernet set $i name="$oldName.lan"
        :log info "Set $oldName to LAN"
      }
    }
  }
  $renameEthernetPort
`)
	fmt.Fprintf(&b, "/interface bridge add name=%s\n", qBrName)
	fmt.Fprintf(&b, `  :foreach i in=[/interface ethernet find where name~".*[.]lan\$"] do={
    :local lanName [/interface ethernet get $i name]
    /interface bridge port add bridge=%s interface=$lanName
  }
`, qBrName)
	fmt.Fprintf(&b, "/ip address add address=%s interface=%s\n", netCalc.AdminIP, qBrName)

	// setupDHCP
	fmt.Fprintf(&b, "/ip pool add name=%s ranges=%s\n", qPoolName, netCalc.DHCPRange)
	fmt.Fprintf(&b, "/ip dhcp-server add address-pool=%s disabled=no interface=%s lease-time=7d\n", qPoolName, qBrName)
	fmt.Fprintf(&b, "/ip dhcp-server network add address=%s dns-server=%s gateway=%s\n", netCalc.DHCPNetwork, cfg.DNSServer, netCalc.Gateway)

	// setupPPPoE
	fmt.Fprintf(&b, "/interface pppoe-client add disabled=no interface=%s user=%s password=%s add-default-route=yes use-peer-dns=no name=%s\n",
		qWanName, qPPPoEUser, qPPPoEPassword, qPPPoEName)
	fmt.Fprintf(&b, "/ip firewall nat add chain=srcnat action=masquerade out-interface=%s\n", qPPPoEName)
	fmt.Fprintf(&b, "/ip dns set servers=%s allow-remote-requests=yes\n", cfg.DNSServer)

	// setupService
	b.WriteString("/ip service disable telnet,ftp,api,api-ssl\n")
	fmt.Fprintf(&b, "/ip service set ssh port=%s\n", cfg.SSHPort)
	fmt.Fprintf(&b, "/ip service set www port=%s\n", cfg.WWWPort)

	// setupEmail
	if cfg.EmailUser != "" && cfg.EmailPassword != "" && cfg.EmailHost != "" {
		qEmailUser, err := QuoteROS(cfg.EmailUser)
		if err != nil {
			return nil, err
		}
		qEmailPass, err := QuoteROS(cfg.EmailPassword)
		if err != nil {
			return nil, err
		}
		qEmailHost, err := QuoteROS(cfg.EmailHost)
		if err != nil {
			return nil, err
		}
		fmt.Fprintf(&b, "/tool e-mail set from=%s user=%s password=%s server=%s\n", qEmailUser, qEmailUser, qEmailPass, qEmailHost)
	} else {
		b.WriteString("# emailUser, emailPassword, emailHost is not set, skip email setup\n")
	}

	// setupFirewall
	const lanList = "lan"
	b.WriteString("/ip cloud set ddns-enabled=yes ddns-update-interval=2m update-time=yes\n")
	fmt.Fprintf(&b, "/ip firewall address-list add address=%s-%s list=%s\n", netCalc.HostMin, netCalc.HostMax, lanList)
	b.WriteString(`/ip firewall filter add action=accept chain=input comment="established related" connection-state=established,related` + "\n")
	b.WriteString(`/ip firewall filter add action=drop chain=input comment="drop blacklist" src-address-list=blacklist` + "\n")
	b.WriteString(`/ip firewall filter add action=reject chain=input comment="reject upnp" dst-port=2828 protocol=tcp reject-with=icmp-network-unreachable src-address-list=!upnplist` + "\n")
	b.WriteString(`/ip firewall filter add action=reject chain=input comment="reject upnp" dst-port=1900 protocol=udp src-address-list=!upnplist` + "\n")
	fmt.Fprintf(&b, "/ip firewall filter add action=accept chain=input comment=\"allow lan traffic\" src-address-list=%s\n", lanList)
	b.WriteString(`/ip firewall filter add action=accept chain=input comment="allow icmp" protocol=icmp` + "\n")
	fmt.Fprintf(&b, "/ip firewall filter add action=accept chain=input comment=\"allow ssh port from lan\" dst-port=%s protocol=tcp src-address-list=%s\n", cfg.SSHPort, lanList)
	fmt.Fprintf(&b, "/ip firewall filter add action=accept chain=input comment=\"allow www port\" dst-port=%s protocol=tcp\n", cfg.WWWPort)
	fmt.Fprintf(&b, "/ip firewall filter add action=accept chain=input comment=\"allow winbox port from lan\" dst-port=%s protocol=tcp src-address-list=%s\n", cfg.WinboxPort, lanList)
	b.WriteString(`/ip firewall filter add action=drop chain=input comment="drop other traffic"` + "\n")

	// setupUser
	fmt.Fprintf(&b, "/user add name=%s password=%s group=full\n", qAdminUser, qAdminPass)
	b.WriteString("/user disable admin\n")
	b.WriteString("}\n")
	b.WriteString("$setup\n")

	return &SetupResult{
		Network: netCalc,
		Script:  b.String(),
	}, nil
}
