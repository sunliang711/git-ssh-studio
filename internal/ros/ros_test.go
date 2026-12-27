package ros

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"git-ssh-studio/internal/paths"
	"git-ssh-studio/internal/safefs"
)

const samplePortMappingConfig = `gateway=10.1.1.1
subnet=10.1.1.0/24
bridge=br-lan
wan=pppoe-out1
dynWanTag=pm-dnat
hairpinTag=pm-hairpin
addressList=pub_ip

mappings=(
"udp|51820|10.1.1.33||wireguard"
"tcp|2200|10.1.1.33|22|socks33 ssh"
"tcp|50000-51000|10.1.1.33||frps tcp"
"tcp|7205|10.1.1.33||http proxy only for aliyun|47.92.194.5"
)

# "tcp|52400|10.1.1.121|32400|plex server gamePC"
`

func TestParseAndGeneratePortMapping(t *testing.T) {
	parsed, err := ParseConfig(samplePortMappingConfig, false)
	if err != nil {
		t.Fatalf("ParseConfig failed: %v", err)
	}
	if len(parsed.PortMapping.Mappings) != 4 {
		t.Fatalf("mappings count = %d, want 4", len(parsed.PortMapping.Mappings))
	}

	res, err := GeneratePortMapping(parsed.PortMapping)
	if err != nil {
		t.Fatalf("GeneratePortMapping failed: %v", err)
	}
	if res.RuleCount != 4 {
		t.Fatalf("RuleCount = %d, want 4", res.RuleCount)
	}

	// Safe tag-based cleanup header (no positional numbers=$counter remove).
	if strings.Contains(res.Script, "numbers=$counter") || strings.Contains(res.Script, "use the forllowing") {
		t.Fatalf("cleanup header must not use positional remove or uncommented prose:\n%s", res.Script)
	}
	for _, want := range []string{
		`# 仅清理本工具生成的端口映射规则（不影响 WAN masquerade 及其他手工规则）`,
		`/ip firewall nat remove [find chain=dstnat action=dst-nat comment~"pm-dnat\$"]`,
		`/ip firewall nat remove [find chain=srcnat action=masquerade comment~"pm-hairpin\$"]`,
	} {
		if !strings.Contains(res.Script, want) {
			t.Fatalf("missing cleanup line %q:\n%s", want, res.Script)
		}
	}

	// Single port with default toPorts = dstPort and tagged dstnat comment
	if !strings.Contains(res.Script, `/ip firewall nat add chain=dstnat action=dst-nat protocol=udp dst-address-list=pub_ip dst-port=51820 to-addresses=10.1.1.33 to-ports=51820 comment="wireguard pm-dnat"`) {
		t.Fatalf("missing wireguard dstnat:\n%s", res.Script)
	}
	// Multiple intra-subnet mappings share a single generic Hairpin NAT rule
	genericHairpin := `/ip firewall nat add chain=srcnat action=masquerade src-address=10.1.1.0/24 dst-address=10.1.1.0/24 out-interface=br-lan comment="pm-hairpin"`
	if strings.Count(res.Script, genericHairpin) != 1 {
		t.Fatalf("expected exactly 1 generic hairpin rule, got %d:\n%s", strings.Count(res.Script, genericHairpin), res.Script)
	}
	if strings.Contains(res.Script, `comment="socks33 ssh pm-hairpin"`) {
		t.Fatalf("intra-subnet mapping should not emit per-mapping hairpin rule:\n%s", res.Script)
	}
	// Multi-port omits to-ports and uses dst-port
	if !strings.Contains(res.Script, `/ip firewall nat add chain=dstnat action=dst-nat protocol=tcp dst-address-list=pub_ip dst-port=50000-51000 to-addresses=10.1.1.33 comment="frps tcp pm-dnat"`) {
		t.Fatalf("missing multi-port dstnat without to-ports:\n%s", res.Script)
	}
	if strings.Contains(res.Script, `dst-port=50000-51000 to-addresses=10.1.1.33 to-ports=`) {
		t.Fatalf("multi-port should not emit to-ports:\n%s", res.Script)
	}
	// src-address appears on dstnat only
	if !strings.Contains(res.Script, `dst-address-list=pub_ip src-address=47.92.194.5 dst-port=7205`) {
		t.Fatalf("missing src-address filter on dstnat:\n%s", res.Script)
	}
	if strings.Contains(res.Script, `chain=srcnat action=masquerade protocol=tcp src-address=47.92.194.5`) {
		t.Fatalf("src-address should not replace subnet on srcnat:\n%s", res.Script)
	}
	// Cross-subnet mapping target emits a dedicated hairpin rule
	crossCfg := parsed.PortMapping
	crossCfg.Mappings = []PortMapping{{
		Protocol: "tcp", DstPort: "8443", ToAddresses: "10.2.1.10", ToPorts: "443", Comment: "remote-subnet",
	}}
	crossRes, err := GeneratePortMappingWithOptions(crossCfg, false)
	if err != nil {
		t.Fatalf("cross-subnet GeneratePortMappingWithOptions failed: %v", err)
	}
	if !strings.Contains(crossRes.Script, `/ip firewall nat add chain=srcnat action=masquerade protocol=tcp src-address=10.1.1.0/24 out-interface=br-lan dst-address=10.2.1.10 dst-port=443 comment="remote-subnet pm-hairpin"`) {
		t.Fatalf("expected dedicated hairpin rule for cross-subnet target:\n%s", crossRes.Script)
	}

	// Single-rule preview without cleanup header.
	singleCfg := parsed.PortMapping
	singleCfg.Mappings = parsed.PortMapping.Mappings[1:2]
	singleRes, err := GeneratePortMappingWithOptions(singleCfg, false)
	if err != nil {
		t.Fatalf("GeneratePortMappingWithOptions(false) failed: %v", err)
	}
	if strings.Contains(singleRes.Script, `/ip firewall nat remove`) {
		t.Fatalf("single-rule preview without header should not emit remove snippet:\n%s", singleRes.Script)
	}
	if !strings.Contains(singleRes.Script, `comment="socks33 ssh pm-dnat"`) {
		t.Fatalf("single-rule preview missing tagged rule:\n%s", singleRes.Script)
	}

	// Empty tags must never generate empty regex comment~"\$".
	emptyTagCfg := parsed.PortMapping
	emptyTagCfg.DynWanTag = ""
	emptyTagCfg.HairpinTag = ""
	emptyTagRes, err := GeneratePortMappingWithOptions(emptyTagCfg, true)
	if err != nil {
		t.Fatalf("GeneratePortMappingWithOptions empty tags failed: %v", err)
	}
	if strings.Contains(emptyTagRes.Script, `comment~"\$"`) {
		t.Fatalf("empty tag must not emit match-all regex:\n%s", emptyTagRes.Script)
	}
	if !strings.Contains(emptyTagRes.Script, `/ip firewall nat remove [find chain=dstnat action=dst-nat dst-address-list="pub_ip"]`) {
		t.Fatalf("expected dst-address-list fallback when dynWanTag is empty:\n%s", emptyTagRes.Script)
	}
	if !strings.Contains(emptyTagRes.Script, `hairpinTag 为空，已跳过回流规则自动清理`) {
		t.Fatalf("expected hairpin skip notice when hairpinTag is empty:\n%s", emptyTagRes.Script)
	}

	// Regex metacharacters in custom tags must be escaped.
	metaTagCfg := parsed.PortMapping
	metaTagCfg.DynWanTag = "[pm:dnat]"
	metaTagCfg.HairpinTag = "pm.hairpin+"
	metaTagRes, err := GeneratePortMappingWithOptions(metaTagCfg, true)
	if err != nil {
		t.Fatalf("GeneratePortMappingWithOptions meta tags failed: %v", err)
	}
	if !strings.Contains(metaTagRes.Script, `comment~"\\[pm:dnat\\]\$"`) || !strings.Contains(metaTagRes.Script, `comment~"pm\\.hairpin\\+\$"`) {
		t.Fatalf("expected escaped regex metacharacters in cleanup header:\n%s", metaTagRes.Script)
	}
}

func TestCalculateNetworkAndGenerateSetup(t *testing.T) {
	calc, err := CalculateNetwork("10.1.0.0/24")
	if err != nil {
		t.Fatalf("CalculateNetwork failed: %v", err)
	}
	if calc.HostMin != "10.1.0.1" || calc.HostMax != "10.1.0.254" || calc.AdminIP != "10.1.0.1/24" || calc.DHCPRange != "10.1.0.2-10.1.0.254" {
		t.Fatalf("unexpected calc: %+v", calc)
	}

	if _, err := CalculateNetwork("10.1.0.0/31"); err == nil {
		t.Fatalf("expected /31 to fail")
	}

	res, err := GenerateSetup(SetupConfig{
		Subnet:            "10.1.1.0/24",
		AdminUserPassword: `p@ss"word$1`,
		PPPoEUser:         "pppoe-u",
		PPPoEPassword:     "pppoe-p",
		EmailUser:         "ops@example.com",
		EmailPassword:     "mailpass",
		EmailHost:         "smtp.example.com",
	})
	if err != nil {
		t.Fatalf("GenerateSetup failed: %v", err)
	}
	if !strings.Contains(res.Script, `:log info "ros-setup: starting initialization"`) || !strings.Contains(res.Script, `:delay 10s`) || !strings.Contains(res.Script, `/file remove [find name="setup.rsc"]`) {
		t.Fatalf("missing startup delay / log / self-delete:\n%s", res.Script)
	}
	if strings.Contains(res.Script, `:global setup do={`) {
		t.Fatalf("setup.rsc should no longer wrap everything in :global setup:\n%s", res.Script)
	}
	if !strings.Contains(res.Script, `password="p@ss\"word\$1"`) {
		t.Fatalf("expected escaped password in script:\n%s", res.Script)
	}
	if !strings.Contains(res.Script, `/ip address add address=10.1.1.1/24 interface="br-lan"`) {
		t.Fatalf("expected adminIP 10.1.1.1/24:\n%s", res.Script)
	}
	if !strings.Contains(res.Script, `/tool e-mail set from="ops@example.com"`) {
		t.Fatalf("expected email setup:\n%s", res.Script)
	}
	if !strings.Contains(res.Script, `/ip firewall mangle add action=change-mss chain=forward comment="pppoe clamp-to-pmtu" new-mss=clamp-to-pmtu out-interface-list="WAN" protocol=tcp tcp-flags=syn tcp-mss=1453-65535`) {
		t.Fatalf("expected pppoe MSS clamp rule using WAN interface-list:\n%s", res.Script)
	}
	if !strings.Contains(res.Script, `/ip firewall filter add action=accept chain=input comment="allow lan traffic" in-interface-list="LAN"`) {
		t.Fatalf("expected allow lan traffic rule:\n%s", res.Script)
	}
	if strings.Contains(res.Script, `allow www port`) {
		t.Fatalf("expected LAN-only www (8000) rule skipped when allow lan traffic is present:\n%s", res.Script)
	}
	if !strings.Contains(res.Script, `/ip firewall filter add action=accept chain=input comment="allow winbox port" dst-port=8291 in-interface-list="WAN" protocol=tcp`) {
		t.Fatalf("expected winbox (8291) to allow WAN access by default:\n%s", res.Script)
	}
	if !strings.Contains(res.Script, `/ip service disable [find name="reverse-proxy"]`) {
		t.Fatalf("expected reverse-proxy disable rule:\n%s", res.Script)
	}
	if !strings.Contains(res.Script, `/ip firewall filter add action=reject chain=input comment="reject upnp" dst-port=2828 in-interface-list="LAN" protocol=tcp reject-with=icmp-network-unreachable src-address-list=!upnplist`) ||
		!strings.Contains(res.Script, `/ip firewall filter add action=reject chain=input comment="reject upnp" dst-port=1900 in-interface-list="LAN" protocol=udp src-address-list=!upnplist`) {
		t.Fatalf("expected reject upnp rules restricted to LAN interface-list:\n%s", res.Script)
	}
	if !strings.Contains(res.Script, `/ip firewall filter add action=accept chain=input comment="allow icmp" limit=5,10:packet protocol=icmp`) {
		t.Fatalf("expected rate-limited allow icmp rule:\n%s", res.Script)
	}
	if !strings.Contains(res.Script, `/ip ssh set strong-crypto=yes`) {
		t.Fatalf("expected strong-crypto=yes in core services:\n%s", res.Script)
	}
	if strings.Contains(res.Script, `:global renameEthernetPort`) {
		t.Fatalf("renameEthernetPort must not leave a :global variable in environment:\n%s", res.Script)
	}
	if !strings.Contains(res.Script, `if ($curName ~ "[.](wan|lan)\$")`) || !strings.Contains(res.Script, `:local defName [/interface ethernet get $i default-name]`) {
		t.Fatalf("expected idempotent port rename using default-name:\n%s", res.Script)
	}
	ftIdx := strings.Index(res.Script, `comment="defconf: fasttrack"`)
	fwdInvIdx := strings.Index(res.Script, `chain=forward comment="defconf: drop invalid"`)
	fwdWanIdx := strings.Index(res.Script, `comment="defconf: drop all from WAN not DSTNATed"`)
	if ftIdx < 0 || fwdInvIdx < 0 || fwdWanIdx < 0 || ftIdx > fwdInvIdx || fwdInvIdx > fwdWanIdx {
		t.Fatalf("expected forward guard rules after fasttrack:\n%s", res.Script)
	}
}

func TestServiceDefaultConfigAndSave(t *testing.T) {
	home := t.TempDir()
	p, err := paths.Discover(home)
	if err != nil {
		t.Fatal(err)
	}
	sfs := &safefs.Manager{
		BackupDir:       p.BackupDir,
		IsSensitivePath: p.IsSensitivePath,
	}
	svc := &Service{Paths: p, SafeFS: sfs}

	if err := os.MkdirAll(filepath.Dir(p.ROSConfigFile), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p.ROSConfigFile, []byte(samplePortMappingConfig), 0o600); err != nil {
		t.Fatal(err)
	}

	ov, err := svc.Overview("")
	if err != nil {
		t.Fatalf("Overview failed: %v", err)
	}
	wantCfg := filepath.Join(home, ".local", "apps", "init", "tools", "rosScripts", "config")
	if !ov.ConfigExists || ov.ConfigPath != wantCfg {
		t.Fatalf("unexpected overview config path: %+v", ov)
	}
	if len(ov.PortMapping.Mappings) != 4 || ov.PortMappingScript == "" {
		t.Fatalf("expected parsed mappings and generated script: %+v", ov)
	}

	// SetupFromConfig should read subnet & brName from default config and merge overrides.
	setupRes, err := svc.SetupFromConfig("", false, SetupConfig{
		AdminUserPassword: "secret",
		PPPoEUser:         "u1",
		PPPoEPassword:     "p1",
	})
	if err != nil {
		t.Fatalf("SetupFromConfig failed: %v", err)
	}
	if setupRes.Network.Subnet != "10.1.1.0/24" || setupRes.ConfigPath != p.ROSConfigFile {
		t.Fatalf("expected setup to inherit 10.1.1.0/24 from default config: %+v", setupRes)
	}

	// SaveConfig should preserve trailing commented mappings while adding a rule.
	pm := ov.PortMapping
	pm.Mappings = append(pm.Mappings, PortMapping{
		Protocol:    "tcp",
		DstPort:     "8080",
		ToAddresses: "10.1.1.50",
		Comment:     "web",
	})
	saveRes, err := svc.SaveConfig(SaveConfigRequest{
		PortMapping: pm,
		DryRun:      false,
	})
	if err != nil {
		t.Fatalf("SaveConfig failed: %v", err)
	}
	if !saveRes.HasDiff || saveRes.BackupID == "" {
		t.Fatalf("expected diff and backup ID: %+v", saveRes)
	}
	savedRaw, err := os.ReadFile(p.ROSConfigFile)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(savedRaw), `"tcp|8080|10.1.1.50||web"`) {
		t.Fatalf("missing newly saved rule:\n%s", string(savedRaw))
	}
	if !strings.Contains(string(savedRaw), `# "tcp|52400|10.1.1.121|32400|plex server gamePC"`) {
		t.Fatalf("commented mapping line should be preserved:\n%s", string(savedRaw))
	}
}

func TestGenerateSetupDHCPFastTrackAndIPv6(t *testing.T) {
	res, err := GenerateSetup(SetupConfig{
		Subnet:            "10.2.0.0/24",
		WanMode:           WanModeDHCP,
		WanPort:           2,
		AdminUserPassword: "admin-secret",
		EnableFastTrack:   BoolPtr(true),
		EnableIPv6:        true,
		IPv6PoolName:      "v6Pool",
		IPv6PrefixLength:  64,
		EmailHost:         "smtp.163.com",
		EmailPort:         "465",
		EmailTLS:          "yes",
		EmailUser:         "bot@163.com",
		EmailPassword:     "authcode",
	})
	if err != nil {
		t.Fatalf("GenerateSetup (dhcp+ft+v6) failed: %v", err)
	}

	checks := []string{
		`:local wanPort 2`,
		`/ip dhcp-client remove [find interface="ether2.wan"]`,
		`/ip dhcp-client add interface="ether2.wan" disabled=no add-default-route=yes use-peer-dns=no`,
		`/interface list find name="LAN"`,
		`/interface list member add list="LAN" interface="br-lan"`,
		`/interface list find name="WAN"`,
		`/interface list member add list="WAN" interface="ether2.wan"`,
		`/ip firewall nat add chain=srcnat action=masquerade out-interface-list="WAN"`,
		`/ip service set winbox port=8291`,
		`/tool e-mail set from="bot@163.com" user="bot@163.com" password="authcode" server="smtp.163.com" port=465 tls=yes`,
		`/ip firewall filter add action=fasttrack-connection chain=forward comment="defconf: fasttrack" connection-state=established,related`,
		`/ipv6 settings set disable-ipv6=no forward=yes`,
		`/ipv6 dhcp-client add add-default-route=yes comment="dhcpv6Client" dhcp-options="" interface="ether2.wan" pool-name="v6Pool" pool-prefix-length=64 request=prefix use-peer-dns=no`,
		`/ipv6 address add address=::1 comment="v6" from-pool="v6Pool" interface="br-lan" advertise=yes no-dad=yes`,
		`/ipv6 nd set [ find default=yes ] interface="br-lan" advertise-dns=yes`,
		`/ipv6 firewall filter add action=fasttrack-connection chain=forward comment="defconf: fasttrack6" connection-state=established,related`,
		`in-interface-list=!"LAN"`,
	}
	for _, want := range checks {
		if !strings.Contains(res.Script, want) {
			t.Fatalf("missing expected line %q in script:\n%s", want, res.Script)
		}
	}
	if strings.Contains(res.Script, "pppoe-client") {
		t.Fatalf("DHCP WAN mode should not emit pppoe-client:\n%s", res.Script)
	}
	if strings.Contains(res.Script, "mtu=1492") {
		t.Fatalf("DHCP WAN mode with auto MTU should not force mtu=1492:\n%s", res.Script)
	}
	if strings.Contains(res.Script, "clamp-to-pmtu") {
		t.Fatalf("DHCP WAN mode should not emit PPPoE MSS clamp rule:\n%s", res.Script)
	}
	if !strings.Contains(res.Script, `in-interface-list="WAN"`) {
		t.Fatalf("DHCP WAN mode should drop non-dstnat forward from WAN interface-list:\n%s", res.Script)
	}
}

func TestGenerateSetupSnippets(t *testing.T) {
	// 1. IPv6 standalone snippet does not require admin or PPPoE passwords, and enables fasttrack6 by default.
	v6Res, err := GenerateSetupSnippet(SetupConfig{
		WanMode:   WanModePPPoE,
		PPPoEName: "pppoe-out1",
		BrName:    "br-lan",
	}, SetupSnippetOptions{
		Module:          ModuleIPv6,
		CleanupExisting: true,
	})
	if err != nil {
		t.Fatalf("IPv6 snippet failed: %v", err)
	}
	if strings.Contains(v6Res.Script, ":global setup") {
		t.Fatalf("snippet must not wrap in :global setup:\n%s", v6Res.Script)
	}
	if !strings.Contains(v6Res.Script, `interface="br-lan" advertise-dns=yes mtu=1492`) || !strings.Contains(v6Res.Script, `defconf: fasttrack6`) {
		t.Fatalf("IPv6 PPPoE snippet missing interface=br-lan/mtu=1492 or fasttrack6:\n%s", v6Res.Script)
	}
	if !strings.Contains(v6Res.Script, `/ipv6 firewall filter remove [find comment~"^defconf:"]`) {
		t.Fatalf("IPv6 snippet with cleanup_existing should remove existing rules:\n%s", v6Res.Script)
	}
	if !strings.Contains(v6Res.Script, `/ipv6 firewall mangle remove [find chain=forward comment="pppoe clamp-to-pmtu"]`) ||
		!strings.Contains(v6Res.Script, `/ipv6 firewall mangle add action=change-mss chain=forward comment="pppoe clamp-to-pmtu" new-mss=clamp-to-pmtu out-interface-list="WAN" protocol=tcp tcp-flags=syn tcp-mss=1433-65535`) ||
		!strings.Contains(v6Res.Script, `/interface list find name="WAN"`) {
		t.Fatalf("IPv6 PPPoE snippet should ensure WAN interface-list and IPv6 mangle MSS clamp rule:\n%s", v6Res.Script)
	}

	// 2. Services snippet must add firewall accept rules BEFORE changing /ip service ports.
	svcRes, err := GenerateSetupSnippet(SetupConfig{
		SSHPort:    "20022",
		WWWPort:    "8080",
		WinboxPort: "8292",
	}, SetupSnippetOptions{
		Module:          ModuleServices,
		PlaceBeforeZero: true,
	})
	if err != nil {
		t.Fatalf("services snippet failed: %v", err)
	}
	fwIdx := strings.Index(svcRes.Script, `dst-port=20022`)
	svcIdx := strings.Index(svcRes.Script, `/ip service set ssh port=20022`)
	if fwIdx < 0 || svcIdx < 0 || fwIdx > svcIdx {
		t.Fatalf("services snippet must place firewall rule before /ip service set:\n%s", svcRes.Script)
	}
	if !strings.Contains(svcRes.Script, `/ip service set winbox port=8292`) {
		t.Fatalf("services snippet missing winbox port set:\n%s", svcRes.Script)
	}
	if !strings.Contains(svcRes.Script, "{\n  :local inFirst [/ip firewall filter find chain=input dynamic=no]") {
		t.Fatalf("services snippet place-before block must be wrapped in braces with dynamic=no:\n%s", svcRes.Script)
	}

	// 3. FastTrack snippet with place_before_zero + IPv6 fasttrack6.
	ftRes, err := GenerateSetupSnippet(SetupConfig{}, SetupSnippetOptions{
		Module:          ModuleFastTrack,
		PlaceBeforeZero: true,
		IncludeIPv6FT:   true,
		CleanupExisting: true,
	})
	if err != nil {
		t.Fatalf("fasttrack snippet failed: %v", err)
	}
	if !strings.Contains(ftRes.Script, "{\n  :local ftFirst [/ip firewall filter find chain=forward dynamic=no]") ||
		!strings.Contains(ftRes.Script, "{\n  :local ft6First [/ipv6 firewall filter find chain=forward dynamic=no]") {
		t.Fatalf("fasttrack snippet place-before blocks must be wrapped in braces with dynamic=no:\n%s", ftRes.Script)
	}
	if !strings.Contains(ftRes.Script, `place-before=($ftFirst->0)`) || !strings.Contains(ftRes.Script, `place-before=($ft6First->0)`) {
		t.Fatalf("fasttrack snippet missing safe place-before:\n%s", ftRes.Script)
	}

	// 4. ParseConfig supports new setup keys in strict mode.
	rawConf := `subnet=10.9.0.0/24
wanMode=dhcp
wanPort=1
enableFastTrack=true
enableIPv6=true
ipv6PoolName=myV6
ipv6PrefixLength=60
ipv6NDMTU=1480
sshLanOnly=true
wwwLanOnly=true
`
	parsed, err := ParseConfig(rawConf, true)
	if err != nil {
		t.Fatalf("ParseConfig strict failed: %v", err)
	}
	if parsed.Setup.WanMode != WanModeDHCP || !BoolOr(parsed.Setup.EnableFastTrack, false) || !parsed.Setup.EnableIPv6 || parsed.Setup.IPv6PoolName != "myV6" || !BoolOr(parsed.Setup.WWWLanOnly, false) {
		t.Fatalf("unexpected parsed setup: %+v", parsed.Setup)
	}

	// 5. FastTrack defaults to enabled, and can be explicitly disabled.
	defaultRes, err := GenerateSetup(SetupConfig{
		WanMode:           WanModeDHCP,
		AdminUserPassword: "secret",
	})
	if err != nil {
		t.Fatalf("default GenerateSetup failed: %v", err)
	}
	if !strings.Contains(defaultRes.Script, `defconf: fasttrack`) {
		t.Fatalf("FastTrack should be enabled by default:\n%s", defaultRes.Script)
	}
	if !strings.Contains(defaultRes.Script, `/ip dhcp-server network add address=10.1.0.0/24 dns-server=10.1.0.1 gateway=10.1.0.1`) || !strings.Contains(defaultRes.Script, `/ip dns set servers=223.5.5.5,119.29.29.29 allow-remote-requests=yes`) {
		t.Fatalf("default DHCP DNS should follow router IP (10.1.0.1) while upstream DNS remains 223.5.5.5,119.29.29.29:\n%s", defaultRes.Script)
	}
	if !strings.Contains(defaultRes.Script, `lease-time=1d`) {
		t.Fatalf("default DHCP lease-time should be 1d:\n%s", defaultRes.Script)
	}
	noFTRes, err := GenerateSetup(SetupConfig{
		WanMode:           WanModeDHCP,
		AdminUserPassword: "secret",
		EnableFastTrack:   BoolPtr(false),
	})
	if err != nil {
		t.Fatalf("GenerateSetup with FastTrack disabled failed: %v", err)
	}
	if strings.Contains(noFTRes.Script, `defconf: fasttrack`) {
		t.Fatalf("FastTrack should be omitted when explicitly disabled:\n%s", noFTRes.Script)
	}

	// 6. lan_dhcp and wan snippets support cleanup_existing for idempotent re-runs.
	lanClean, err := GenerateSetupSnippet(SetupConfig{
		Subnet: "10.30.0.0/24",
		BrName: "br-lan",
	}, SetupSnippetOptions{
		Module:          ModuleLanDHCP,
		IncludeBridge:   true,
		CleanupExisting: true,
	})
	if err != nil {
		t.Fatalf("lan_dhcp cleanup snippet failed: %v", err)
	}
	for _, want := range []string{
		`if ([:len [/interface bridge find name="br-lan"]] = 0)`,
		`/ip dhcp-server remove [find interface="br-lan" or address-pool="dhcpPool1"]`,
		`/ip dhcp-server network remove [find address="10.30.0.0/24"]`,
		`/ip pool remove [find name="dhcpPool1"]`,
		`/ip address remove [find interface="br-lan" address="10.30.0.1/24"]`,
	} {
		if !strings.Contains(lanClean.Script, want) {
			t.Fatalf("lan_dhcp cleanup snippet missing %q:\n%s", want, lanClean.Script)
		}
	}

	wanClean, err := GenerateSetupSnippet(SetupConfig{
		WanMode:       WanModePPPoE,
		PPPoEUser:     "u",
		PPPoEPassword: "p",
		PPPoEName:     "pppoe-out1",
	}, SetupSnippetOptions{
		Module:          ModuleWAN,
		CleanupExisting: true,
	})
	if err != nil {
		t.Fatalf("wan cleanup snippet failed: %v", err)
	}
	for _, want := range []string{
		`/ip firewall nat remove [find chain=srcnat action=masquerade out-interface="pppoe-out1"]`,
		`/ip firewall nat remove [find chain=srcnat action=masquerade out-interface-list="WAN"]`,
		`/ip firewall mangle remove [find chain=forward comment="pppoe clamp-to-pmtu"]`,
		`/interface list member remove [find list="WAN" interface="pppoe-out1"]`,
		`/interface pppoe-client remove [find name="pppoe-out1"]`,
	} {
		if !strings.Contains(wanClean.Script, want) {
			t.Fatalf("wan cleanup snippet missing %q:\n%s", want, wanClean.Script)
		}
	}
	natRmIdx := strings.Index(wanClean.Script, `/ip firewall nat remove`)
	memberRmIdx := strings.Index(wanClean.Script, `/interface list member remove`)
	pppoeRmIdx := strings.Index(wanClean.Script, `/interface pppoe-client remove`)
	if natRmIdx > pppoeRmIdx || memberRmIdx > pppoeRmIdx {
		t.Fatalf("wan cleanup must remove NAT and WAN list member before removing pppoe-client interface:\n%s", wanClean.Script)
	}

	fwClean, err := GenerateSetupSnippet(SetupConfig{
		Subnet:        "10.30.0.0/24",
		WanMode:       WanModePPPoE,
		EnableUPnP:    true,
		UPnPWhitelist: "10.30.0.5|nas",
		EnableIPv6:    true,
		MgmtWhitelist: "1.2.3.4|office\n240e:1234::/48|home-v6",
	}, SetupSnippetOptions{
		Module: ModuleFirewall,
	})
	if err != nil {
		t.Fatalf("firewall cleanup snippet failed: %v", err)
	}
	for _, want := range []string{
		`/ip firewall address-list remove [find list=mgmt_whitelist]`,
		`/ip firewall filter remove [find chain=forward comment~"^defconf: (fasttrack|accept established,related,untracked|drop invalid|drop all from WAN not DSTNATed)"]`,
		`/ip upnp interfaces remove [find]`,
		`/ip firewall address-list add address=10.30.0.5 list=upnplist comment="nas"`,
		`comment="drop invalid" connection-state=invalid`,
		`comment="allow ssh port" dst-port=20000 in-interface-list="WAN" protocol=tcp src-address-list=mgmt_whitelist`,
		`comment="defconf: fasttrack" connection-state=established,related`,
		`comment="defconf: drop invalid" connection-state=invalid`,
		`comment="defconf: drop all from WAN not DSTNATed"`,
		`/ip service set ssh port=20000`,
		`/tool mac-server set allowed-interface-list="LAN"`,
		`/ipv6 firewall address-list add address=240e:1234::/48 list=mgmt_whitelist comment="home-v6"`,
		`/ipv6 firewall filter add action=fasttrack-connection chain=forward comment="defconf: fasttrack6"`,
	} {
		if !strings.Contains(fwClean.Script, want) {
			t.Fatalf("firewall unified snippet missing %q:\n%s", want, fwClean.Script)
		}
	}
	if strings.Contains(fwClean.Script, `port from lan`) {
		t.Fatalf("firewall snippet should skip redundant LAN-only port rules:\n%s", fwClean.Script)
	}
	if strings.Contains(fwClean.Script, `list="lan"`) || strings.Contains(fwClean.Script, `list=lan`) {
		t.Fatalf("firewall snippet should not emit unused lan address-list:\n%s", fwClean.Script)
	}
	// UPnP list population must appear before reject upnp input rule, and firewall accept before /ip service set.
	if strings.Index(fwClean.Script, `list=upnplist`) > strings.Index(fwClean.Script, `comment="reject upnp"`) {
		t.Fatalf("upnplist should be populated before reject upnp rule:\n%s", fwClean.Script)
	}
	if strings.Index(fwClean.Script, `comment="allow ssh port"`) > strings.Index(fwClean.Script, `/ip service set ssh port=20000`) {
		t.Fatalf("firewall allow ssh rule must precede /ip service set ssh:\n%s", fwClean.Script)
	}
	// Legacy .conf files containing deprecated lanListName still parse cleanly in strict mode.
	if _, err := ParseConfig("lanListName=local\nsubnet=10.1.0.0/24\n", true); err != nil {
		t.Fatalf("legacy lanListName should be accepted by ParseConfig: %v", err)
	}
}

func TestDNSCacheSizeExtraServicesBackupAndCFDDNS(t *testing.T) {
	// 1. DNS cache-size normalization prevents RouterOS treating "10M" as 10,000,000 KiB.
	for _, tc := range []struct {
		in   string
		want string
	}{
		{"", "10240KiB"},
		{"10M", "10240KiB"},
		{"10MiB", "10240KiB"},
		{"4mb", "4096KiB"},
		{"2048KiB", "2048KiB"},
		{"4096", "4096KiB"},
	} {
		got, err := normalizeDNSCacheSize(tc.in)
		if err != nil || got != tc.want {
			t.Fatalf("normalizeDNSCacheSize(%q) = (%q, %v), want (%q, nil)", tc.in, got, err, tc.want)
		}
	}
	if _, err := normalizeDNSCacheSize("100K"); err == nil {
		t.Fatalf("expected <512KiB to fail")
	}

	// Default full script emits cache-size=10240KiB.
	wanRes, err := GenerateSetupSnippet(SetupConfig{WanMode: WanModeDHCP}, SetupSnippetOptions{Module: ModuleWAN})
	if err != nil {
		t.Fatalf("wan snippet failed: %v", err)
	}
	if !strings.Contains(wanRes.Script, `cache-size=10240KiB`) {
		t.Fatalf("expected default cache-size=10240KiB:\n%s", wanRes.Script)
	}

	// 2. Per-service customization when disable_legacy_svcs=false.
	svcRes, err := GenerateSetupSnippet(SetupConfig{
		SSHPort:           "20000",
		WWWPort:           "8000",
		WinboxPort:        "8291",
		DisableLegacySvcs: BoolPtr(false),
		ExtraServices: []ExtraServiceConfig{
			{Name: "telnet", Enabled: false},
			{Name: "ftp", Enabled: true, Port: "2121", LanOnly: BoolPtr(true)},
			{Name: "api", Enabled: true, Port: "8788", LanOnly: BoolPtr(false)},
			{Name: "api-ssl", Enabled: false},
			{Name: "reverse-proxy", Enabled: true, Port: "4443", LanOnly: BoolPtr(false)},
		},
	}, SetupSnippetOptions{
		Module:          ModuleServices,
		CleanupExisting: true,
		PlaceBeforeZero: true,
	})
	if err != nil {
		t.Fatalf("custom services snippet failed: %v", err)
	}
	for _, want := range []string{
		`allow api port" dst-port=8788 in-interface-list="WAN" protocol=tcp`,
		`allow reverse-proxy port" dst-port=4443 in-interface-list="WAN" protocol=tcp`,
		`/ip service disable [find name="telnet"]`,
		`/ip service set [find name="ftp"] disabled=no port=2121`,
		`/ip service set [find name="api"] disabled=no port=8788`,
		`/ip service disable [find name="api-ssl"]`,
		`/ip service set [find name="reverse-proxy"] disabled=no port=4443`,
	} {
		if !strings.Contains(svcRes.Script, want) {
			t.Fatalf("custom services snippet missing %q:\n%s", want, svcRes.Script)
		}
	}
	if strings.Contains(svcRes.Script, `allow ftp port`) {
		t.Fatalf("LAN-only ftp should be skipped in unified ModuleServices snippet:\n%s", svcRes.Script)
	}

	// 3. Backup snippet with encryption + .rsc export.
	bakRes, err := GenerateSetupSnippet(SetupConfig{
		BackupEmailTo:    "ops@example.com",
		BackupPrefix:     "Home-ROS-",
		BackupInterval:   "7d",
		BackupEncrypt:    true,
		BackupPassword:   `bk"p$1`,
		BackupIncludeRSC: BoolPtr(true),
	}, SetupSnippetOptions{
		Module:          ModuleBackup,
		CleanupExisting: true,
	})
	if err != nil {
		t.Fatalf("backup snippet failed: %v", err)
	}
	for _, want := range []string{
		`/system scheduler remove [find name="ros-backup"]`,
		`/system script remove [find name="ros-backup"]`,
		`/system script add name="ros-backup"`,
		`/export show-sensitive file=\$backupName`,
		`interval=7d`,
	} {
		if !strings.Contains(bakRes.Script, want) {
			t.Fatalf("backup snippet missing %q:\n%s", want, bakRes.Script)
		}
	}

	// 4. Cloudflare DDNS dual-stack snippet with placeholder credentials.
	cfRes, err := GenerateSetupSnippet(SetupConfig{
		WanMode:      WanModePPPoE,
		PPPoEName:    "pppoe-out1",
		BrName:       "br-lan",
		CFDDNSDomain: "home.example.com",
		CFDDNSMailTo: "ops@example.com",
		CFDDNSTTL:    300,
	}, SetupSnippetOptions{
		Module:          ModuleCFDDNS,
		CleanupExisting: true,
	})
	if err != nil {
		t.Fatalf("cf_ddns snippet failed: %v", err)
	}
	for _, want := range []string{
		`name="cf-ddns-env"`,
		`name="init-ddns-cf-vars"`,
		`name="ddns-cf-core"`,
		`name="ddns-cf-fast"`,
		`name="ddns-cf-sync"`,
		`name="ddns-cf-fast" interval=2m`,
		`name="ddns-cf-sync" interval=1d`,
		`/ppp profile add name="pppoe-cf-ddns" change-tcp-mss=yes`,
		`/ppp profile set [find name="pppoe-cf-ddns"] change-tcp-mss=yes`,
		`from-pool=\$ipv6Pool`,
		`<YOUR_ZONE_ID>`,
		`<YOUR_CF_API_TOKEN>`,
	} {
		if !strings.Contains(cfRes.Script, want) {
			t.Fatalf("cf_ddns snippet missing %q:\n%s", want, cfRes.Script)
		}
	}
	for _, forbidden := range []string{
		`add name="ddns-cf4-fast"`,
		`add name="ddns-cf4-sync"`,
		`add name="ddns-cf6-fast"`,
		`add name="ddns-cf6-sync"`,
		`$message`,
	} {
		if strings.Contains(cfRes.Script, forbidden) {
			t.Fatalf("cf_ddns snippet must not contain %q:\n%s", forbidden, cfRes.Script)
		}
	}
	if len(cfRes.Warnings) < 3 {
		t.Fatalf("expected placeholder credential warning, got: %+v", cfRes.Warnings)
	}

	// 4.1 CF DDNS in DHCP mode or with cfDdnsPppOnUp=false must not touch PPP profile.
	cfNoPPP, err := GenerateSetupSnippet(SetupConfig{
		WanMode:       WanModePPPoE,
		PPPoEName:     "pppoe-out1",
		CFDDNSDomain:  "home.example.com",
		CFDDNSPPPOnUp: BoolPtr(false),
	}, SetupSnippetOptions{Module: ModuleCFDDNS})
	if err != nil {
		t.Fatalf("cf_ddns no-ppp snippet failed: %v", err)
	}
	if strings.Contains(cfNoPPP.Script, `pppoe-cf-ddns`) {
		t.Fatalf("did not expect pppoe-cf-ddns profile when cfDdnsPppOnUp=false:\n%s", cfNoPPP.Script)
	}

	// 4.2 Full setup with PPPoE + CF DDNS binds pppoe-out1 directly to pppoe-cf-ddns, and SSH snippet supports strong-crypto.
	fullCFSetup, err := GenerateSetup(SetupConfig{
		Subnet:            "10.1.1.0/24",
		WanMode:           WanModePPPoE,
		PPPoEUser:         "u",
		PPPoEPassword:     "p",
		AdminUserPassword: "Str0ng!Pass#2026",
		EnableCFDDNS:      true,
		CFDDNSDomain:      "home.example.com",
		SSHStrongCrypto:   BoolPtr(false),
	})
	if err != nil {
		t.Fatalf("full setup with CF DDNS failed: %v", err)
	}
	if !strings.Contains(fullCFSetup.Script, `profile="pppoe-cf-ddns"`) {
		t.Fatalf("expected pppoe-client bound to pppoe-cf-ddns in full setup:\n%s", fullCFSetup.Script)
	}
	if !strings.Contains(fullCFSetup.Script, `/ip ssh set strong-crypto=no`) {
		t.Fatalf("expected strong-crypto=no when disabled:\n%s", fullCFSetup.Script)
	}
	sshSnip, err := GenerateSetupSnippet(SetupConfig{}, SetupSnippetOptions{Module: ModuleSSH})
	if err != nil {
		t.Fatalf("ModuleSSH snippet failed: %v", err)
	}
	if !strings.Contains(sshSnip.Script, `strong-crypto=yes`) {
		t.Fatalf("expected strong-crypto=yes in ModuleSSH snippet:\n%s", sshSnip.Script)
	}

	// 5. ParseConfig accepts new keys in strict mode.
	rawConf := `subnet=10.1.0.0/24
dnsCacheSize=10M
enableBackup=true
backupEmailTo=ops@example.com
backupInterval=5d
backupIncludeRSC=true
enableCFDDNS=true
cfDdnsDomain=home.example.com
cfDdnsTTL=1
cfDdnsProxied=true
`
	parsed, err := ParseConfig(rawConf, true)
	if err != nil {
		t.Fatalf("ParseConfig strict failed for new keys: %v", err)
	}
	if parsed.Setup.DNSCacheSize != "10M" || !parsed.Setup.EnableBackup || !parsed.Setup.EnableCFDDNS || parsed.Setup.CFDDNSTTL != 1 || !parsed.Setup.CFDDNSProxied {
		t.Fatalf("unexpected parsed config: %+v", parsed.Setup)
	}
}

func TestSystemEnhancementsAndMerge(t *testing.T) {
	// 1. Custom DHCP pool range + validation errors.
	lanRes, err := GenerateSetupSnippet(SetupConfig{
		Subnet:        "10.1.1.0/24",
		DHCPPoolStart: "10.1.1.100",
		DHCPPoolEnd:   "10.1.1.199",
	}, SetupSnippetOptions{Module: ModuleLanDHCP})
	if err != nil {
		t.Fatalf("custom dhcp pool failed: %v", err)
	}
	if !strings.Contains(lanRes.Script, "ranges=10.1.1.100-10.1.1.199") {
		t.Fatalf("expected custom dhcp range, got:\n%s", lanRes.Script)
	}
	if lanRes.Network == nil || lanRes.Network.DHCPRange != "10.1.1.100-10.1.1.199" {
		t.Fatalf("unexpected network calc: %+v", lanRes.Network)
	}
	for _, bad := range []SetupConfig{
		{Subnet: "10.1.1.0/24", DHCPPoolStart: "10.1.1.100"},
		{Subnet: "10.1.1.0/24", DHCPPoolStart: "10.1.1.1", DHCPPoolEnd: "10.1.1.50"},
		{Subnet: "10.1.1.0/24", DHCPPoolStart: "10.1.1.200", DHCPPoolEnd: "10.1.1.100"},
		{Subnet: "10.1.1.0/24", DHCPPoolStart: "10.1.2.10", DHCPPoolEnd: "10.1.2.20"},
	} {
		if _, err := GenerateSetupSnippet(bad, SetupSnippetOptions{Module: ModuleLanDHCP}); err == nil {
			t.Fatalf("expected error for invalid dhcp pool %+v", bad)
		}
	}

	// 2. Time & NTP snippet.
	timeRes, err := GenerateSetupSnippet(SetupConfig{
		TimeZone:   "Asia/Tokyo",
		NTPServers: "time.apple.com, ntp.nict.jp",
	}, SetupSnippetOptions{Module: ModuleTimeNTP, CleanupExisting: true})
	if err != nil {
		t.Fatalf("time_ntp snippet failed: %v", err)
	}
	for _, want := range []string{
		`/system clock set time-zone-name="Asia/Tokyo"`,
		`/system ntp client set enabled=yes`,
		`/system ntp client servers remove [find]`,
		`/system ntp client servers add address="time.apple.com"`,
		`/system ntp client servers add address="ntp.nict.jp"`,
	} {
		if !strings.Contains(timeRes.Script, want) {
			t.Fatalf("time_ntp missing %q:\n%s", want, timeRes.Script)
		}
	}

	// 3. SSH key & params ordering inside full setup.rsc (target 7.25 emits known-hosts-validation).
	fullRes, err := GenerateSetup(SetupConfig{
		TargetROSVersion:        ROSVersion725,
		Subnet:                  "10.1.1.0/24",
		DHCPPoolStart:           "10.1.1.100",
		DHCPPoolEnd:             "10.1.1.199",
		WanMode:                 WanModeDHCP,
		AdminUser:               "ops",
		AdminUserPassword:       "SecPass123",
		EnableSSHConfig:         true,
		SSHHostKeyType:          "rsa",
		SSHKnownHostsValidation: BoolPtr(false),
		SSHPublicKey:            "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITestKey ops@mac",
		SSHKeyComment:           "M3Air",
		EnableUPnP:              true,
		UPnPWhitelist:           "10.1.1.29|qbittorrent\n10.1.1.164 plex server",
		EnableLogFilter:         BoolPtr(true),
		EnableConntrackTuning:   BoolPtr(true),
	})
	if err != nil {
		t.Fatalf("full setup with new options failed: %v", err)
	}
	userIdx := strings.Index(fullRes.Script, `/user add name="ops"`)
	keyIdx := strings.Index(fullRes.Script, `/user ssh-keys add user="ops" key="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITestKey M3Air"`)
	if userIdx < 0 || keyIdx < 0 || keyIdx < userIdx {
		t.Fatalf("ssh-keys add must appear after user add (user=%d, key=%d):\n%s", userIdx, keyIdx, fullRes.Script)
	}
	for _, want := range []string{
		`/system clock set time-zone-name="Asia/Shanghai"`,
		`/ip ssh set host-key-type=rsa known-hosts-validation=no`,
		`/ip upnp set enabled=yes allow-disable-external-interface=yes`,
		`/ip firewall address-list add address=10.1.1.29 list=upnplist comment="qbittorrent"`,
		`/ip firewall address-list add address=10.1.1.164 list=upnplist comment="plex server"`,
		`/system logging set [find action=memory topics~"^info"] topics=info,!fetch`,
		`/ip firewall connection tracking set udp-timeout=10s`,
	} {
		if !strings.Contains(fullRes.Script, want) {
			t.Fatalf("full setup missing %q:\n%s", want, fullRes.Script)
		}
	}

	// 4. Standalone snippet modules for ssh, upnp, logging, conntrack.
	upnpRes, err := GenerateSetupSnippet(SetupConfig{
		WanMode:       WanModePPPoE,
		PPPoEName:     "pppoe-out1",
		BrName:        "br-lan",
		UPnPWhitelist: "10.1.1.29",
	}, SetupSnippetOptions{Module: ModuleUPnP, CleanupExisting: true})
	if err != nil || !strings.Contains(upnpRes.Script, `/ip upnp interfaces remove [find]`) {
		t.Fatalf("upnp cleanup snippet failed: err=%v script=%v", err, upnpRes)
	}
	if _, err := GenerateSetupSnippet(SetupConfig{
		EnableSSHConfig: true,
		SSHHostKeyType:  "dsa",
	}, SetupSnippetOptions{Module: ModuleSSH}); err == nil {
		t.Fatal("expected error for invalid sshHostKeyType")
	}

	// 5. ParseConfig strict mode accepts all new keys.
	parsed, err := ParseConfig(`dhcpPoolStart=10.1.1.100
dhcpPoolEnd=10.1.1.199
enableTimeNTP=true
timeZone=Asia/Shanghai
enableNTP=true
ntpServers=time.apple.com,time.windows.com
enableSSHConfig=true
sshPublicKey=ssh-ed25519 AAAAC3 test
sshKeyComment=laptop
sshHostKeyType=rsa
sshKnownHostsValidation=false
enableUPnP=true
upnpAllowDisableExt=true
upnpWhitelist=10.1.1.29|qb
enableLogFilter=true
logFilterTopics=info,!fetch
enableConntrackTuning=true
conntrackUDPTimeout=10s
`, true)
	if err != nil {
		t.Fatalf("strict ParseConfig failed: %v", err)
	}
	if parsed.Setup.DHCPPoolStart != "10.1.1.100" || parsed.Setup.TimeZone != "Asia/Shanghai" || !parsed.Setup.EnableUPnP || !BoolOr(parsed.Setup.EnableLogFilter, false) || !BoolOr(parsed.Setup.EnableConntrackTuning, false) {
		t.Fatalf("unexpected parsed fields: %+v", parsed.Setup)
	}

	// 6. MergeSetupConfig preserves previously missed fields and new fields.
	base := SetupConfig{
		DNSCacheSize: "16M",
		ExtraServices: []ExtraServiceConfig{
			{Name: "ftp", Enabled: true, Port: "2121", LanOnly: BoolPtr(true)},
		},
		EnableBackup:          true,
		BackupEmailTo:         "ops@example.com",
		EnableCFDDNS:          true,
		CFDDNSDomain:          "home.example.com",
		TimeZone:              "Asia/Shanghai",
		EnableLogFilter:       BoolPtr(true),
		EnableConntrackTuning: BoolPtr(true),
		ConntrackUDPTimeout:   "15s",
	}
	over := SetupConfig{
		DHCPPoolStart: "10.1.1.100",
		DHCPPoolEnd:   "10.1.1.199",
		EnableUPnP:    true,
		UPnPWhitelist: "10.1.1.29",
	}
	merged := MergeSetupConfig(base, over)
	if merged.DNSCacheSize != "16M" || len(merged.ExtraServices) != 1 || merged.ExtraServices[0].Port != "2121" {
		t.Fatalf("merge lost dnsCacheSize or extraServices: %+v", merged)
	}
	if !merged.EnableBackup || merged.BackupEmailTo != "ops@example.com" || !merged.EnableCFDDNS || merged.CFDDNSDomain != "home.example.com" {
		t.Fatalf("merge lost backup/cf_ddns fields: %+v", merged)
	}
	if merged.TimeZone != "Asia/Shanghai" || !BoolOr(merged.EnableLogFilter, false) || !BoolOr(merged.EnableConntrackTuning, false) || merged.ConntrackUDPTimeout != "15s" || merged.DHCPPoolStart != "10.1.1.100" || !merged.EnableUPnP {
		t.Fatalf("merge lost new fields: %+v", merged)
	}
}

func TestSetupHardeningChecksProfilesAndConfSave(t *testing.T) {
	// 1. Version gating + linkage warnings + fault-tolerant wrapping.
	res, err := GenerateSetup(SetupConfig{
		TargetROSVersion:        ROSVersion722,
		StartupDelaySec:         IntPtr(15),
		SelfDeleteScript:        BoolPtr(false),
		Subnet:                  "10.1.1.0/24",
		WanMode:                 WanModeDHCP,
		AdminUser:               "ops",
		AdminUserPassword:       "SecPass123",
		EnableBackup:            true,
		BackupEmailTo:           "ops@example.com",
		EnableCFDDNS:            true,
		CFDDNSDomain:            "home.example.com",
		EnableLogFilter:         BoolPtr(false),
		EnableUPnP:              true,
		EnableSSHConfig:         true,
		SSHHostKeyType:          "rsa",
		SSHKnownHostsValidation: BoolPtr(false),
	})
	if err != nil {
		t.Fatalf("GenerateSetup failed: %v", err)
	}
	if !strings.Contains(res.Script, ":delay 15s") {
		t.Fatalf("expected custom startup delay:\n%s", res.Script)
	}
	if strings.Contains(res.Script, "known-hosts-validation") {
		t.Fatalf("expected known-hosts-validation skipped on 7.22:\n%s", res.Script)
	}
	if strings.Contains(res.Script, `/file remove [find name="setup.rsc"]`) {
		t.Fatalf("expected self-delete disabled:\n%s", res.Script)
	}
	if !strings.Contains(res.Script, `:log error "ros-setup: backup failed"`) || !strings.Contains(res.Script, `:log error "ros-setup: cf-ddns failed"`) {
		t.Fatalf("expected optional blocks wrapped with on-error logging:\n%s", res.Script)
	}
	adminIdx := strings.Index(res.Script, `/user add name="ops"`)
	backupIdx := strings.Index(res.Script, `name="ros-backup"`)
	if adminIdx < 0 || backupIdx < 0 || adminIdx > backupIdx {
		t.Fatalf("admin must be created before optional blocks (admin=%d, backup=%d)", adminIdx, backupIdx)
	}
	joinedWarnings := strings.Join(res.Warnings, "\n")
	for _, want := range []string{
		"未启用或未填全 Email SMTP",
		"device-mode",
		"日志降噪",
		"upnplist 白名单为空",
		"低于 7.25",
		"手动执行 /file remove",
	} {
		if !strings.Contains(joinedWarnings, want) {
			t.Fatalf("expected warning containing %q, got:\n%s", want, joinedWarnings)
		}
	}

	emailRes, err := GenerateSetupSnippet(SetupConfig{
		EmailHost:     "smtp.resend.com",
		EmailPort:     "465",
		EmailTLS:      "yes",
		EmailUser:     "resend",
		EmailFrom:     "noreply@example.com",
		EmailPassword: "re_secret_key",
	}, SetupSnippetOptions{Module: ModuleEmail})
	if err != nil {
		t.Fatalf("GenerateSetupSnippet(email) with email_from failed: %v", err)
	}
	if !strings.Contains(emailRes.Script, `/tool e-mail set from="noreply@example.com" user="resend" password="re_secret_key" server="smtp.resend.com" port=465 tls=yes`) {
		t.Fatalf("expected distinct from and user in email snippet:\n%s", emailRes.Script)
	}

	// Backup recipient falls back to emailFrom before emailUser.
	if got := effectiveBackupEmailTo(SetupConfig{EmailUser: "resend", EmailFrom: "noreply@example.com"}); got != "noreply@example.com" {
		t.Fatalf("effectiveBackupEmailTo = %q, want noreply@example.com", got)
	}

	// ParseConfig & RenderUpdatedSetupConfig round-trip emailFrom.
	parsedEmail, err := ParseConfig("emailHost=smtp.resend.com\nemailUser=resend\nemailFrom=noreply@example.com\n", false)
	if err != nil {
		t.Fatalf("ParseConfig emailFrom failed: %v", err)
	}
	if parsedEmail.Setup.EmailFrom != "noreply@example.com" {
		t.Fatalf("parsed EmailFrom = %q, want noreply@example.com", parsedEmail.Setup.EmailFrom)
	}
	renderedEmail := RenderUpdatedSetupConfig("", parsedEmail.Setup, true)
	if !strings.Contains(renderedEmail, "emailFrom=noreply@example.com") {
		t.Fatalf("expected emailFrom in rendered conf:\n%s", renderedEmail)
	}
	if got := MergeSetupConfig(SetupConfig{EmailFrom: "base@example.com"}, SetupConfig{}); got.EmailFrom != "base@example.com" {
		t.Fatalf("MergeSetupConfig dropped EmailFrom: %q", got.EmailFrom)
	}

	// 2. Profile store CRUD + secret redaction by default.
	tmp := t.TempDir()
	p, err := paths.Discover(tmp)
	if err != nil {
		t.Fatalf("Discover failed: %v", err)
	}
	sfs := &safefs.Manager{BackupDir: p.BackupDir, IsSensitivePath: p.IsSensitivePath}
	svc := &Service{Paths: p, SafeFS: sfs}

	list, err := svc.SaveProfile(SaveSetupProfileRequest{
		Name: "home-shros",
		Setup: SetupConfig{
			Subnet:            "10.1.1.0/24",
			AdminUserPassword: "top-secret-password",
			CFDDNSToken:       "cf-secret-token",
		},
	})
	if err != nil {
		t.Fatalf("SaveProfile failed: %v", err)
	}
	if len(list) != 1 || list[0].Setup.AdminUserPassword != "" || list[0].Setup.CFDDNSToken != "" {
		t.Fatalf("expected redacted secrets in profile, got: %+v", list)
	}
	if _, err := svc.DeleteProfile("home-shros"); err != nil {
		t.Fatalf("DeleteProfile failed: %v", err)
	}
	after, err := svc.ListProfiles()
	if err != nil || len(after) != 0 {
		t.Fatalf("expected empty profiles after delete, err=%v list=%+v", err, after)
	}

	// 3. RenderUpdatedSetupConfig preserves portMapping block and updates setup keys.
	origConf := `gateway=10.1.1.1
subnet=10.1.1.0/24
bridge=br-lan
wan=pppoe-out1
adminUserPassword=old-secret
mappings=(
"tcp|2200|10.1.1.33|22|socks33 ssh"
)
`
	updatedConf := RenderUpdatedSetupConfig(origConf, SetupConfig{
		TargetROSVersion:  ROSVersion725,
		StartupDelaySec:   IntPtr(5),
		SelfDeleteScript:  BoolPtr(true),
		Subnet:            "10.2.0.0/24",
		AdminUserPassword: "new-secret-should-redact",
		EnableLogFilter:   BoolPtr(true),
	}, true)
	if !strings.Contains(updatedConf, `"tcp|2200|10.1.1.33|22|socks33 ssh"`) {
		t.Fatalf("expected mappings preserved:\n%s", updatedConf)
	}
	if strings.Contains(updatedConf, "new-secret-should-redact") || strings.Contains(updatedConf, "old-secret") {
		t.Fatalf("expected secrets redacted:\n%s", updatedConf)
	}
	if _, err := ParseConfig(updatedConf, false); err != nil {
		t.Fatalf("updated conf failed ParseConfig: %v\n%s", err, updatedConf)
	}
}

func TestRouterIPGatewayPasswordWarningAndDefaults(t *testing.T) {
	// 1. Default log filter & conntrack enabled; explicit weak password warns without error.
	res, err := GenerateSetup(SetupConfig{
		Subnet:            "10.1.0.0/24",
		RouterIP:          "10.1.0.254",
		DHCPGateway:       "10.1.0.2",
		WanMode:           WanModeDHCP,
		AdminUser:         "adminx",
		AdminUserPassword: "123",
	})
	if err != nil {
		t.Fatalf("expected weak password NOT to block generation, got err: %v", err)
	}
	if res.Network.AdminIP != "10.1.0.254/24" || res.Network.Gateway != "10.1.0.2" {
		t.Fatalf("unexpected network overrides: %+v", res.Network)
	}
	if !strings.Contains(res.Script, `topics=info,!fetch`) || !strings.Contains(res.Script, `udp-timeout=10s`) {
		t.Fatalf("expected logging & conntrack enabled by default:\n%s", res.Script)
	}
	if !strings.Contains(res.Script, `/ip dhcp-server network add address=10.1.0.0/24 dns-server=10.1.0.254 gateway=10.1.0.2`) {
		t.Fatalf("expected default DHCP DNS to follow custom RouterIP (10.1.0.254):\n%s", res.Script)
	}
	if !strings.Contains(strings.Join(res.Warnings, "\n"), "管理员密码强度偏弱") {
		t.Fatalf("expected weak password warning, got: %+v", res.Warnings)
	}
	if strings.Contains(strings.Join(res.Warnings, "\n"), "日志降噪") {
		t.Fatalf("did not expect log filter warning when default-on: %+v", res.Warnings)
	}

	// 2. Explicit false turns off default-on logging/conntrack.
	offRes, err := GenerateSetup(SetupConfig{
		Subnet:                "10.1.0.0/24",
		WanMode:               WanModeDHCP,
		AdminUserPassword:     "Str0ng!Pass#2026",
		EnableLogFilter:       BoolPtr(false),
		EnableConntrackTuning: BoolPtr(false),
		EnableCFDDNS:          true,
		CFDDNSDomain:          "home.example.com",
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if strings.Contains(offRes.Script, `topics=info,!fetch`) || strings.Contains(offRes.Script, `udp-timeout=10s`) {
		t.Fatalf("expected logging & conntrack disabled when explicitly false:\n%s", offRes.Script)
	}
	if !strings.Contains(strings.Join(offRes.Warnings, "\n"), "日志降噪") {
		t.Fatalf("expected CF DDNS log filter warning when explicitly turned off: %+v", offRes.Warnings)
	}

	// 3. Reject DHCP range overlapping custom routerIP or dhcpGateway.
	for _, bad := range []SetupConfig{
		{Subnet: "10.1.0.0/24", RouterIP: "10.1.0.254", DHCPPoolStart: "10.1.0.200", DHCPPoolEnd: "10.1.0.254"},
		{Subnet: "10.1.0.0/24", DHCPGateway: "10.1.0.150", DHCPPoolStart: "10.1.0.100", DHCPPoolEnd: "10.1.0.199"},
	} {
		if _, err := GenerateSetupSnippet(bad, SetupSnippetOptions{Module: ModuleLanDHCP}); err == nil {
			t.Fatalf("expected overlap error for %+v", bad)
		}
	}

	// 4. Explicit dhcpDNS override, invalid dhcpDNS error, self-loop upstream warning, and .conf round-trip.
	customDNSRes, err := GenerateSetup(SetupConfig{
		Subnet:            "10.1.1.0/24",
		DHCPDNS:           "10.1.1.2, 223.5.5.5",
		DNSServer:         "10.1.1.1,223.5.5.5",
		WanMode:           WanModeDHCP,
		AdminUserPassword: "Str0ng!Pass#2026",
	})
	if err != nil {
		t.Fatalf("GenerateSetup with custom dhcpDNS failed: %v", err)
	}
	if !strings.Contains(customDNSRes.Script, `/ip dhcp-server network add address=10.1.1.0/24 dns-server=10.1.1.2,223.5.5.5 gateway=10.1.1.1`) {
		t.Fatalf("expected custom dhcpDNS in dhcp-server network:\n%s", customDNSRes.Script)
	}
	if !strings.Contains(strings.Join(customDNSRes.Warnings, "\n"), "DNS 递归死循环") {
		t.Fatalf("expected upstream DNS self-loop warning, got: %+v", customDNSRes.Warnings)
	}
	if _, err := GenerateSetup(SetupConfig{
		Subnet:            "10.1.1.0/24",
		DHCPDNS:           "not-an-ip",
		WanMode:           WanModeDHCP,
		AdminUserPassword: "Str0ng!Pass#2026",
	}); err == nil {
		t.Fatal("expected error for invalid dhcpDNS")
	}
	renderedConf := RenderUpdatedSetupConfig("", SetupConfig{
		DHCPDNS:   "10.1.1.2",
		DNSServer: "223.5.5.5,119.29.29.29",
	}, true)
	parsedConf, err := ParseConfig(renderedConf, true)
	if err != nil {
		t.Fatalf("ParseConfig failed: %v\n%s", err, renderedConf)
	}
	if parsedConf.Setup.DHCPDNS != "10.1.1.2" {
		t.Fatalf("expected dhcpDNS=10.1.1.2 after round-trip, got %q", parsedConf.Setup.DHCPDNS)
	}
	if merged := MergeSetupConfig(SetupConfig{}, parsedConf.Setup); merged.DHCPDNS != "10.1.1.2" {
		t.Fatalf("expected merged dhcpDNS=10.1.1.2, got %q", merged.DHCPDNS)
	}
}

func TestCFDDNSSyncPubIP(t *testing.T) {
	// 1. Default snippet syncs pub_ip before cache early return.
	res, err := GenerateSetupSnippet(SetupConfig{
		WanMode:      WanModePPPoE,
		PPPoEName:    "pppoe-out1",
		BrName:       "br-lan",
		CFDDNSDomain: "home.example.com",
		CFDDNSZoneID: "zone123",
		CFDDNSToken:  "tok123",
	}, SetupSnippetOptions{Module: ModuleCFDDNS})
	if err != nil {
		t.Fatalf("cf_ddns snippet failed: %v", err)
	}
	for _, want := range []string{
		`:local ipv4PubList \"pub_ip\"`,
		`/ip firewall address-list find list=\$ipv4PubList`,
		`/ip firewall address-list add list=\$ipv4PubList address=\$ipNew comment=\"Public IPv4\"`,
		`/ip firewall address-list set \$pubItem address=\$ipNew`,
	} {
		if !strings.Contains(res.Script, want) {
			t.Fatalf("expected %q in cf_ddns script:\n%s", want, res.Script)
		}
	}
	pubIdx := strings.Index(res.Script, `find list=\$ipv4PubList`)
	earlyReturnIdx := strings.Index(res.Script, `:if (\$useCache && \$ipNew = \$ipOld)`)
	if pubIdx < 0 || earlyReturnIdx < 0 || pubIdx > earlyReturnIdx {
		t.Fatalf("pub_ip sync must run before cache early return (pub=%d, early=%d)", pubIdx, earlyReturnIdx)
	}

	// 2. Explicit disable sets ipv4PubList empty.
	disabledRes, err := GenerateSetupSnippet(SetupConfig{
		CFDDNSDomain:    "home.example.com",
		CFDDNSSyncPubIP: BoolPtr(false),
	}, SetupSnippetOptions{Module: ModuleCFDDNS})
	if err != nil {
		t.Fatalf("disabled sync cf_ddns failed: %v", err)
	}
	if !strings.Contains(disabledRes.Script, `:local ipv4PubList \"\"`) {
		t.Fatalf("expected empty ipv4PubList when disabled:\n%s", disabledRes.Script)
	}

	// 3. Collision warning when v4Pub == v4Cache.
	collRes, err := GenerateSetupSnippet(SetupConfig{
		CFDDNSDomain:      "home.example.com",
		CFDDNSZoneID:      "z",
		CFDDNSToken:       "t",
		CFDDNSV4PubList:   "pub_ip_cf",
		CFDDNSV4CacheList: "pub_ip_cf",
	}, SetupSnippetOptions{Module: ModuleCFDDNS})
	if err != nil {
		t.Fatalf("collision cf_ddns failed: %v", err)
	}
	if !strings.Contains(strings.Join(collRes.Warnings, "\n"), "同名") {
		t.Fatalf("expected same-name warning, got: %+v", collRes.Warnings)
	}

	// 4. ParseConfig inherits addressList into CFDDNSV4PubList unless overridden, and RenderUpdatedSetupConfig persists it.
	parsedInherited, err := ParseConfig("addressList=wan_pub_ip\nenableCFDDNS=true\ncfDdnsDomain=home.example.com\n", false)
	if err != nil {
		t.Fatalf("ParseConfig failed: %v", err)
	}
	if parsedInherited.Setup.CFDDNSV4PubList != "wan_pub_ip" {
		t.Fatalf("CFDDNSV4PubList = %q, want wan_pub_ip", parsedInherited.Setup.CFDDNSV4PubList)
	}

	parsedExplicit, err := ParseConfig("addressList=wan_pub_ip\ncfDdnsSyncPubIP=false\ncfDdnsV4PubList=custom_pub\n", false)
	if err != nil {
		t.Fatalf("ParseConfig explicit failed: %v", err)
	}
	if parsedExplicit.Setup.CFDDNSV4PubList != "custom_pub" || BoolOr(parsedExplicit.Setup.CFDDNSSyncPubIP, true) {
		t.Fatalf("unexpected explicit parsed fields: %+v", parsedExplicit.Setup)
	}

	rendered := RenderUpdatedSetupConfig("", parsedExplicit.Setup, true)
	if !strings.Contains(rendered, "cfDdnsSyncPubIP=false") || !strings.Contains(rendered, "cfDdnsV4PubList=custom_pub") {
		t.Fatalf("RenderUpdatedSetupConfig missing pub_ip fields:\n%s", rendered)
	}
}

func TestEncodeDHCPOption121(t *testing.T) {
	// Exact match against live shros configuration: 0x000a010101100a020a010146
	got, err := EncodeDHCPOption121("10.1.1.1", []LanRouteConfig{
		{DstAddress: "10.2.0.0/16", Gateway: "10.1.1.70", Option121: BoolPtr(true)},
		{DstAddress: "192.168.50.0/24", Gateway: "10.1.1.80", Option121: BoolPtr(false)},
	})
	if err != nil {
		t.Fatalf("EncodeDHCPOption121 failed: %v", err)
	}
	if got != "0x000a010101100a020a010146" {
		t.Fatalf("EncodeDHCPOption121 = %q, want 0x000a010101100a020a010146", got)
	}

	// /24 (3 octets) + /32 (4 octets)
	multi, err := EncodeDHCPOption121("10.1.0.1", []LanRouteConfig{
		{DstAddress: "192.168.10.0/24", Gateway: "10.1.0.2"},
		{DstAddress: "1.2.3.4/32", Gateway: "10.1.0.3"},
	})
	if err != nil {
		t.Fatalf("EncodeDHCPOption121 multi failed: %v", err)
	}
	wantMulti := "0x000a010001" + "18c0a80a0a010002" + "20010203040a010003"
	if multi != wantMulti {
		t.Fatalf("multi = %q, want %q", multi, wantMulti)
	}
}

func TestLanRoutesAndModemAccess(t *testing.T) {
	cfg := SetupConfig{
		Subnet:            "10.1.1.0/24",
		WanMode:           WanModePPPoE,
		PPPoEUser:         "ad123",
		PPPoEPassword:     "pass123",
		AdminUser:         "ops",
		AdminUserPassword: "Str0ng!Pass#2026",
		EnableModemAccess: true,
		ModemInterfaceIP:  "192.168.1.2/24",
		EnableLanRoutes:   true,
		LanRoutes: []LanRouteConfig{
			{DstAddress: "10.2.0.0/16", Gateway: "10.1.1.70", Comment: "tailscale subnet"},
		},
		StaticRoutes: []StaticRouteConfig{
			{DstAddress: "0.0.0.0/0", Gateway: "10.1.1.164", RoutingTable: "wg-mark", Distance: 1, CheckGateway: "ping", Comment: "pang luyou"},
		},
	}

	res, err := GenerateSetup(cfg)
	if err != nil {
		t.Fatalf("GenerateSetup failed: %v", err)
	}
	for _, want := range []string{
		`/ip address add address=192.168.1.2/24 interface="ether1.wan" comment="modem mgmt"`,
		`/ip firewall nat add chain=srcnat action=masquerade out-interface="ether1.wan" dst-address=192.168.1.0/24 comment="modem mgmt masquerade"`,
		`/ip route add dst-address=10.2.0.0/16 gateway=10.1.1.70 routing-table="main" comment="tailscale subnet"`,
		`/ip firewall raw add action=notrack chain=prerouting in-interface="br-lan" src-address=10.1.1.0/24 dst-address=10.2.0.0/16 comment="notrack 10.2.0.0/16 (tailscale subnet)"`,
		`/ip dhcp-server option add code=121 name="opt121-lan-routes" value=0x000a010101100a020a010146`,
		`/ip dhcp-server network set [find address="10.1.1.0/24"] dhcp-option="opt121-lan-routes"`,
		`/routing table add name="wg-mark" fib`,
		`/ip route add dst-address=0.0.0.0/0 gateway=10.1.1.164 routing-table="wg-mark" distance=1 check-gateway=ping comment="pang luyou"`,
	} {
		if !strings.Contains(res.Script, want) {
			t.Fatalf("GenerateSetup missing %q:\n%s", want, res.Script)
		}
	}

	// Standalone lan_routes snippet with cleanupExisting.
	snip, err := GenerateSetupSnippet(cfg, SetupSnippetOptions{Module: ModuleLanRoutes, CleanupExisting: true})
	if err != nil {
		t.Fatalf("GenerateSetupSnippet(lan_routes) failed: %v", err)
	}
	for _, want := range []string{
		`/ip route remove [find dst-address="10.2.0.0/16" routing-table="main"]`,
		`/ip firewall raw remove [find chain=prerouting action=notrack in-interface="br-lan" src-address="10.1.1.0/24" dst-address="10.2.0.0/16"]`,
		`value=0x000a010101100a020a010146`,
	} {
		if !strings.Contains(snip.Script, want) {
			t.Fatalf("lan_routes snippet missing %q:\n%s", want, snip.Script)
		}
	}

	// Validation: modem subnet overlapping LAN subnet must fail.
	badModem := cfg
	badModem.ModemInterfaceIP = "10.1.1.2/24"
	if _, err := GenerateSetup(badModem); err == nil {
		t.Fatal("expected error when modem subnet overlaps LAN subnet")
	}
	badModem.ModemInterfaceIP = "192.168.1.0/24"
	if _, err := GenerateSetup(badModem); err == nil {
		t.Fatal("expected error for modem network address")
	}

	// Round-trip .conf parse & render & merge.
	rendered := RenderUpdatedSetupConfig("", cfg, true)
	parsed, err := ParseConfig(rendered, true)
	if err != nil {
		t.Fatalf("ParseConfig failed on rendered conf: %v\n%s", err, rendered)
	}
	if !parsed.Setup.EnableModemAccess || parsed.Setup.ModemInterfaceIP != "192.168.1.2/24" {
		t.Fatalf("unexpected modem fields after round-trip: %+v", parsed.Setup)
	}
	if !parsed.Setup.EnableLanRoutes || len(parsed.Setup.LanRoutes) != 1 || len(parsed.Setup.StaticRoutes) != 1 {
		t.Fatalf("unexpected route fields after round-trip: %+v", parsed.Setup)
	}
	if parsed.Setup.LanRoutes[0].DstAddress != "10.2.0.0/16" || parsed.Setup.StaticRoutes[0].RoutingTable != "wg-mark" {
		t.Fatalf("unexpected route values: lan=%+v static=%+v", parsed.Setup.LanRoutes, parsed.Setup.StaticRoutes)
	}
	merged := MergeSetupConfig(SetupConfig{}, parsed.Setup)
	if len(merged.LanRoutes) != 1 || len(merged.StaticRoutes) != 1 || !merged.EnableModemAccess {
		t.Fatalf("MergeSetupConfig dropped route/modem fields: %+v", merged)
	}
	if def := WithSetupDefaults(SetupConfig{}); def.TargetROSVersion != ROSVersion725 {
		t.Fatalf("default TargetROSVersion = %q, want %q", def.TargetROSVersion, ROSVersion725)
	}
}

func TestSecretWhitespacePreservedWithWarningsAndStructuredTrimmed(t *testing.T) {
	cfg := SetupConfig{
		Subnet:            " 10.1.1.0/24 ",
		WanMode:           WanModePPPoE,
		PPPoEUser:         " ad123 ",
		PPPoEPassword:     " pppoePass ",
		AdminUser:         " ops ",
		AdminUserPassword: " Admin!234 ",
		EnableEmail:       BoolPtr(true),
		EmailHost:         " smtp.163.com ",
		EmailUser:         " sender@163.com ",
		EmailPassword:     " authCode ",
		EnableBackup:      true,
		BackupEncrypt:     true,
		BackupPassword:    " bkPass ",
		EnableCFDDNS:      true,
		CFDDNSZoneID:      " zone123 ",
		CFDDNSToken:       " cfToken ",
		CFDDNSDomain:      " home.example.com ",
	}

	res, err := GenerateSetup(cfg)
	if err != nil {
		t.Fatalf("GenerateSetup failed: %v", err)
	}

	// Structured fields must be trimmed.
	for _, want := range []string{
		`user="ad123"`,
		`name="ops"`,
		`server="smtp.163.com"`,
		`user="sender@163.com"`,
		`:global \"cfDdnsZoneId\" \"zone123\"`,
		`:local domain \"home.example.com\"`,
	} {
		if !strings.Contains(res.Script, want) {
			t.Fatalf("expected trimmed structured field %q in script:\n%s", want, res.Script)
		}
	}

	// Secret fields must preserve exact leading/trailing spaces without silent trimming.
	for _, wantSecret := range []string{
		`password=" pppoePass "`,
		`password=" Admin!234 "`,
		`password=" authCode "`,
		`password=\" bkPass \"`,
		`:global \"cfDdnsToken\" \" cfToken \"`,
	} {
		if !strings.Contains(res.Script, wantSecret) {
			t.Fatalf("expected exact secret %q preserved in script:\n%s", wantSecret, res.Script)
		}
	}

	// Warnings must flag all 5 secret fields with leading/trailing spaces.
	joined := strings.Join(res.Warnings, "\n")
	for _, wantWarn := range []string{
		"管理员密码首尾包含空格",
		"PPPoE 宽带密码首尾包含空格",
		"Email 密码/授权码首尾包含空格",
		"备份加密密码首尾包含空格",
		"Cloudflare API Token首尾包含空格",
	} {
		if !strings.Contains(joined, wantWarn) {
			t.Fatalf("expected warning %q, got:\n%s", wantWarn, joined)
		}
	}

	// Snippet modes also warn when secret has edge whitespace.
	cfSnip, err := GenerateSetupSnippet(cfg, SetupSnippetOptions{Module: ModuleCFDDNS})
	if err != nil {
		t.Fatalf("cf_ddns snippet failed: %v", err)
	}
	if !strings.Contains(strings.Join(cfSnip.Warnings, "\n"), "Cloudflare API Token首尾包含空格") {
		t.Fatalf("expected CF token whitespace warning in snippet, got: %+v", cfSnip.Warnings)
	}
}

func TestL2AccessHardeningDefaultsAndConfig(t *testing.T) {
	// 1. Default-on in full setup.rsc and services snippet.
	res, err := GenerateSetup(SetupConfig{
		Subnet:            "10.1.1.0/24",
		WanMode:           WanModeDHCP,
		AdminUserPassword: "Str0ng!Pass#2026",
	})
	if err != nil {
		t.Fatalf("GenerateSetup failed: %v", err)
	}
	for _, want := range []string{
		`/tool mac-server set allowed-interface-list="LAN"`,
		`/tool mac-server mac-winbox set allowed-interface-list="LAN"`,
		`/ip neighbor discovery-settings set discover-interface-list="LAN"`,
		`:log error "ros-setup: l2-hardening failed"`,
	} {
		if !strings.Contains(res.Script, want) {
			t.Fatalf("expected %q in default setup:\n%s", want, res.Script)
		}
	}

	snip, err := GenerateSetupSnippet(SetupConfig{}, SetupSnippetOptions{Module: ModuleServices})
	if err != nil {
		t.Fatalf("ModuleServices snippet failed: %v", err)
	}
	if !strings.Contains(snip.Script, `/tool mac-server mac-winbox set allowed-interface-list="LAN"`) ||
		!strings.Contains(snip.Script, `/ip neighbor discovery-settings set discover-interface-list="LAN"`) {
		t.Fatalf("expected L2 hardening in services snippet:\n%s", snip.Script)
	}

	// 2. Explicit false disables them, and round-trips through .conf and MergeSetupConfig.
	offRes, err := GenerateSetup(SetupConfig{
		Subnet:                   "10.1.1.0/24",
		WanMode:                  WanModeDHCP,
		AdminUserPassword:        "Str0ng!Pass#2026",
		MacServerLanOnly:         BoolPtr(false),
		NeighborDiscoveryLanOnly: BoolPtr(false),
	})
	if err != nil {
		t.Fatalf("GenerateSetup(false) failed: %v", err)
	}
	if strings.Contains(offRes.Script, `/tool mac-server`) || strings.Contains(offRes.Script, `/ip neighbor discovery-settings`) {
		t.Fatalf("expected L2 hardening skipped when false:\n%s", offRes.Script)
	}

	rendered := RenderUpdatedSetupConfig("", SetupConfig{
		MacServerLanOnly:         BoolPtr(false),
		NeighborDiscoveryLanOnly: BoolPtr(true),
	}, true)
	parsed, err := ParseConfig(rendered, true)
	if err != nil {
		t.Fatalf("ParseConfig failed: %v\n%s", err, rendered)
	}
	if BoolOr(parsed.Setup.MacServerLanOnly, true) || !BoolOr(parsed.Setup.NeighborDiscoveryLanOnly, false) {
		t.Fatalf("unexpected parsed L2 flags: mac=%v neighbor=%v", parsed.Setup.MacServerLanOnly, parsed.Setup.NeighborDiscoveryLanOnly)
	}
	merged := MergeSetupConfig(SetupConfig{}, parsed.Setup)
	if BoolOr(merged.MacServerLanOnly, true) || !BoolOr(merged.NeighborDiscoveryLanOnly, false) {
		t.Fatalf("unexpected merged L2 flags: %+v", merged)
	}
}

func TestMgmtBruteForceGuard(t *testing.T) {
	// 1. Default protects public SSH (20000) and Winbox (8291) in reverse stage order before allow rules.
	res, err := GenerateSetup(SetupConfig{
		Subnet:            "10.1.1.0/24",
		WanMode:           WanModeDHCP,
		AdminUserPassword: "Str0ng!Pass#2026",
	})
	if err != nil {
		t.Fatalf("GenerateSetup failed: %v", err)
	}
	stage3Idx := strings.Index(res.Script, `comment="mgmt bruteforce -> blacklist"`)
	stage2Idx := strings.Index(res.Script, `comment="mgmt bruteforce stage3"`)
	stage1Idx := strings.Index(res.Script, `comment="mgmt bruteforce stage1"`)
	allowSSHIdx := strings.Index(res.Script, `comment="allow ssh port" dst-port=20000 in-interface-list="WAN" protocol=tcp src-address-list=!blacklist`)
	allowWinboxIdx := strings.Index(res.Script, `comment="allow winbox port" dst-port=8291 in-interface-list="WAN" protocol=tcp src-address-list=!blacklist`)
	if stage3Idx < 0 || stage2Idx < 0 || stage1Idx < 0 || allowSSHIdx < 0 || allowWinboxIdx < 0 {
		t.Fatalf("missing brute-force rules in default setup:\n%s", res.Script)
	}
	if !(stage3Idx < stage2Idx && stage2Idx < stage1Idx && stage1Idx < allowSSHIdx && allowSSHIdx < allowWinboxIdx) {
		t.Fatalf("unexpected rule order: s3=%d s2=%d s1=%d ssh=%d winbox=%d", stage3Idx, stage2Idx, stage1Idx, allowSSHIdx, allowWinboxIdx)
	}

	// 2. Public SSH + WWW + Winbox: protects 20000,8291 and excludes WWW (8000).
	pubRes, err := GenerateSetup(SetupConfig{
		Subnet:            "10.1.1.0/24",
		WanMode:           WanModeDHCP,
		AdminUserPassword: "Str0ng!Pass#2026",
		SSHLanOnly:        BoolPtr(false),
		WWWLanOnly:        BoolPtr(false),
		WinboxLanOnly:     BoolPtr(false),
		MgmtGuardMaxAttempts: 3,
		MgmtGuardWindow:      "2m",
		MgmtGuardBanDuration: "30m",
	})
	if err != nil {
		t.Fatalf("GenerateSetup(all public) failed: %v", err)
	}
	if !strings.Contains(pubRes.Script, `address-list=blacklist address-list-timeout=30m chain=input comment="mgmt bruteforce -> blacklist" connection-state=new dst-port=20000,8291 in-interface-list="WAN" log=yes log-prefix="blacklist: " protocol=tcp src-address-list=mgmt_stage2`) {
		t.Fatalf("expected combined dst-port=20000,8291 rule excluding www:\n%s", pubRes.Script)
	}
	if strings.Contains(pubRes.Script, `comment="mgmt bruteforce stage1" connection-state=new dst-port=20000,8291 in-interface-list="WAN" log=yes`) {
		t.Fatalf("staging rule must not enable log=yes:\n%s", pubRes.Script)
	}
	if strings.Contains(pubRes.Script, `comment="drop blacklist" log=yes`) {
		t.Fatalf("drop blacklist rule must not enable log=yes:\n%s", pubRes.Script)
	}
	if strings.Contains(pubRes.Script, `allow www port" dst-port=8000 in-interface-list="WAN" protocol=tcp src-address-list=!blacklist`) {
		t.Fatalf("www rule must not have blacklist guard:\n%s", pubRes.Script)
	}
	if !strings.Contains(strings.Join(pubRes.Warnings, "\n"), "未纳入连接限频") {
		t.Fatalf("expected www exclusion warning, got: %+v", pubRes.Warnings)
	}

	// 3. All LAN-only emits zero brute-force rules.
	lanRes, err := GenerateSetup(SetupConfig{
		Subnet:            "10.1.1.0/24",
		WanMode:           WanModeDHCP,
		AdminUserPassword: "Str0ng!Pass#2026",
		SSHLanOnly:        BoolPtr(true),
		WWWLanOnly:        BoolPtr(true),
		WinboxLanOnly:     BoolPtr(true),
	})
	if err != nil {
		t.Fatalf("GenerateSetup(all LAN) failed: %v", err)
	}
	if strings.Contains(lanRes.Script, `action=add-src-to-address-list`) {
		t.Fatalf("did not expect brute-force rules when all ports LAN-only:\n%s", lanRes.Script)
	}
	if strings.Contains(lanRes.Script, `port from lan`) {
		t.Fatalf("did not expect redundant LAN-only port rules in full setup:\n%s", lanRes.Script)
	}

	// 4. ModuleServices snippet always emits step-1 cleanup and matches full-script unified WAN rules.
	snip, err := GenerateSetupSnippet(SetupConfig{
		WinboxPort: "28291",
	}, SetupSnippetOptions{
		Module:          ModuleServices,
		PlaceBeforeZero: true,
	})
	if err != nil {
		t.Fatalf("ModuleServices snippet failed: %v", err)
	}
	for _, want := range []string{
		`comment~"^(mgmt bruteforce|allow `,
		`/ip firewall address-list remove [find list=mgmt_whitelist]`,
		`dst-port=20000,28291 in-interface-list="WAN" log=yes log-prefix="blacklist: " protocol=tcp src-address-list=mgmt_stage3 place-before=($inFirst->0)`,
		`comment="allow ssh port" dst-port=20000 in-interface-list="WAN" protocol=tcp src-address-list=!blacklist place-before=($inFirst->0)`,
		`comment="allow winbox port" dst-port=28291 in-interface-list="WAN" protocol=tcp src-address-list=!blacklist place-before=($inFirst->0)`,
	} {
		if !strings.Contains(snip.Script, want) {
			t.Fatalf("ModuleServices snippet missing %q:\n%s", want, snip.Script)
		}
	}
	if strings.Contains(snip.Script, `allow www port`) {
		t.Fatalf("LAN-only www should be skipped in unified ModuleServices snippet:\n%s", snip.Script)
	}

	// 5. Validation & .conf round-trip & MergeSetupConfig.
	if _, err := GenerateSetupSnippet(SetupConfig{MgmtGuardMaxAttempts: 1}, SetupSnippetOptions{Module: ModuleServices}); err == nil {
		t.Fatal("expected error for MgmtGuardMaxAttempts=1")
	}
	rendered := RenderUpdatedSetupConfig("", SetupConfig{
		EnableMgmtBruteForceGuard: BoolPtr(false),
		MgmtGuardMaxAttempts:      5,
		MgmtGuardWindow:           "3m",
		MgmtGuardBanDuration:      "2h",
	}, true)
	parsed, err := ParseConfig(rendered, true)
	if err != nil {
		t.Fatalf("ParseConfig failed: %v", err)
	}
	if BoolOr(parsed.Setup.EnableMgmtBruteForceGuard, true) || parsed.Setup.MgmtGuardMaxAttempts != 5 || parsed.Setup.MgmtGuardWindow != "3m" || parsed.Setup.MgmtGuardBanDuration != "2h" {
		t.Fatalf("unexpected parsed guard config: %+v", parsed.Setup)
	}
	merged := MergeSetupConfig(SetupConfig{}, parsed.Setup)
	if BoolOr(merged.EnableMgmtBruteForceGuard, true) || merged.MgmtGuardMaxAttempts != 5 || merged.MgmtGuardBanDuration != "2h" {
		t.Fatalf("unexpected merged guard config: %+v", merged)
	}
}

func TestScriptFilenameAndIPv6ManagementPorts(t *testing.T) {
	// 1. Custom scriptFilename links ScriptFilename result, self-delete, .conf round-trip, and MergeSetupConfig.
	res, err := GenerateSetup(SetupConfig{
		Subnet:            "10.1.2.0/24",
		WanMode:           WanModeDHCP,
		AdminUserPassword: "Str0ng!Pass#2026",
		ScriptFilename:    "setup-nj-new.rsc",
		EnableIPv6:        true,
		SSHPort:           "20000",
		WWWPort:           "8000",
		WinboxPort:        "8291",
		SSHLanOnly:        BoolPtr(false),
		WWWLanOnly:        BoolPtr(true),
		WinboxLanOnly:     BoolPtr(false),
	})
	if err != nil {
		t.Fatalf("GenerateSetup failed: %v", err)
	}
	if res.ScriptFilename != "setup-nj-new.rsc" {
		t.Fatalf("res.ScriptFilename = %q, want setup-nj-new.rsc", res.ScriptFilename)
	}
	if !strings.Contains(res.Script, `:do { /file remove [find name="setup-nj-new.rsc"] } on-error={}`) {
		t.Fatalf("expected custom self-delete filename in script:\n%s", res.Script)
	}
	if strings.Contains(res.Script, `/file remove [find name="setup.rsc"]`) {
		t.Fatalf("did not expect hardcoded setup.rsc in self-delete:\n%s", res.Script)
	}

	// 2. IPv6 input chain allows public SSH/Winbox before drop !LAN, excludes LAN-only WWW, and adds zero brute-force rules.
	sshV6Rule := `/ipv6 firewall filter add action=accept chain=input comment="allow ssh port" dst-port=20000 protocol=tcp`
	winboxV6Rule := `/ipv6 firewall filter add action=accept chain=input comment="allow winbox port" dst-port=8291 protocol=tcp`
	dropV6Input := `/ipv6 firewall filter add action=drop chain=input comment="defconf: drop everything else not coming from LAN" in-interface-list=!"LAN"`
	sshIdx := strings.Index(res.Script, sshV6Rule)
	winboxIdx := strings.Index(res.Script, winboxV6Rule)
	dropIdx := strings.Index(res.Script, dropV6Input)
	if sshIdx < 0 || winboxIdx < 0 || dropIdx < 0 {
		t.Fatalf("missing IPv6 input management rules or drop rule:\n%s", res.Script)
	}
	if sshIdx > dropIdx || winboxIdx > dropIdx {
		t.Fatalf("IPv6 management accept rules must precede drop !LAN (ssh=%d, winbox=%d, drop=%d)", sshIdx, winboxIdx, dropIdx)
	}
	if strings.Contains(res.Script, `/ipv6 firewall filter add action=accept chain=input comment="allow www port"`) {
		t.Fatalf("LAN-only www must not be opened on IPv6 input:\n%s", res.Script)
	}
	if strings.Contains(res.Script, `/ipv6 firewall filter add action=add-src-to-address-list`) {
		t.Fatalf("IPv6 management ports must not attach brute-force rules:\n%s", res.Script)
	}

	// 3. When all ports are LAN-only or services disabled, no IPv6 management accept rules are emitted.
	lanV6Res, err := GenerateSetup(SetupConfig{
		Subnet:            "10.1.2.0/24",
		WanMode:           WanModeDHCP,
		AdminUserPassword: "Str0ng!Pass#2026",
		EnableIPv6:        true,
		SSHLanOnly:        BoolPtr(true),
		WWWLanOnly:        BoolPtr(true),
		WinboxLanOnly:     BoolPtr(true),
	})
	if err != nil {
		t.Fatalf("GenerateSetup(all LAN v6) failed: %v", err)
	}
	if strings.Contains(lanV6Res.Script, `/ipv6 firewall filter add action=accept chain=input comment="allow `) {
		t.Fatalf("did not expect IPv6 allow port rules when all ports LAN-only:\n%s", lanV6Res.Script)
	}

	// 4. SelfDeleteScript=false warning references custom filename.
	noDelRes, err := GenerateSetup(SetupConfig{
		Subnet:            "10.1.2.0/24",
		WanMode:           WanModeDHCP,
		AdminUserPassword: "Str0ng!Pass#2026",
		ScriptFilename:    "custom-nj.rsc",
		SelfDeleteScript:  BoolPtr(false),
	})
	if err != nil {
		t.Fatalf("GenerateSetup(no self-delete) failed: %v", err)
	}
	if !strings.Contains(strings.Join(noDelRes.Warnings, "\n"), `name="custom-nj.rsc"`) {
		t.Fatalf("expected custom filename in self-delete warning, got: %+v", noDelRes.Warnings)
	}

	// 5. Invalid scriptFilename values are rejected.
	for _, bad := range []string{"../setup.rsc", "sub/setup.rsc", "my setup.rsc", "setup.txt", ".rsc", `bad"name.rsc`} {
		if _, err := GenerateSetup(SetupConfig{
			Subnet:            "10.1.2.0/24",
			WanMode:           WanModeDHCP,
			AdminUserPassword: "Str0ng!Pass#2026",
			ScriptFilename:    bad,
		}); err == nil {
			t.Fatalf("expected validation error for scriptFilename=%q", bad)
		}
	}

	// 6. ModuleIPv6 snippet cleanup & warnings + ModuleServices IPv6 reminder.
	v6Snip, err := GenerateSetupSnippet(SetupConfig{
		SSHPort:       "20022",
		SSHLanOnly:    BoolPtr(false),
		WinboxLanOnly: BoolPtr(true),
		WWWLanOnly:    BoolPtr(true),
	}, SetupSnippetOptions{Module: ModuleIPv6, CleanupExisting: true})
	if err != nil {
		t.Fatalf("ModuleIPv6 snippet failed: %v", err)
	}
	if !strings.Contains(v6Snip.Script, `/ipv6 firewall filter remove [find chain=input comment~"^allow `) {
		t.Fatalf("ModuleIPv6 cleanup should remove old allow port rules:\n%s", v6Snip.Script)
	}
	if !strings.Contains(v6Snip.Script, `dst-port=20022 protocol=tcp`) {
		t.Fatalf("ModuleIPv6 snippet missing public SSH port 20022:\n%s", v6Snip.Script)
	}
	if !strings.Contains(strings.Join(v6Snip.Warnings, "\n"), "20022") {
		t.Fatalf("expected IPv6 snippet warning mentioning 20022, got: %+v", v6Snip.Warnings)
	}

	svcSnip, err := GenerateSetupSnippet(SetupConfig{
		EnableIPv6: true,
	}, SetupSnippetOptions{Module: ModuleServices})
	if err != nil {
		t.Fatalf("ModuleServices snippet failed: %v", err)
	}
	if !strings.Contains(strings.Join(svcSnip.Warnings, "\n"), "IPv6") {
		t.Fatalf("expected ModuleServices warning reminding IPv6 sync, got: %+v", svcSnip.Warnings)
	}

	// 7. .conf round-trip and MergeSetupConfig for scriptFilename.
	rendered := RenderUpdatedSetupConfig("", SetupConfig{ScriptFilename: "setup-nj.rsc"}, true)
	parsed, err := ParseConfig(rendered, true)
	if err != nil {
		t.Fatalf("ParseConfig failed: %v", err)
	}
	if parsed.Setup.ScriptFilename != "setup-nj.rsc" {
		t.Fatalf("parsed ScriptFilename = %q, want setup-nj.rsc", parsed.Setup.ScriptFilename)
	}
	if got := MergeSetupConfig(SetupConfig{ScriptFilename: "base.rsc"}, SetupConfig{}); got.ScriptFilename != "base.rsc" {
		t.Fatalf("MergeSetupConfig dropped ScriptFilename: %q", got.ScriptFilename)
	}
}

func TestMgmtWhitelist(t *testing.T) {
	// 1. Mixed IPv4 + IPv6 + domain splits address-lists properly, guards both IPv4 & IPv6, and skips brute-force.
	res, err := GenerateSetup(SetupConfig{
		Subnet:            "10.1.1.0/24",
		WanMode:           WanModeDHCP,
		AdminUserPassword: "Str0ng!Pass#2026",
		EnableIPv6:        true,
		SSHLanOnly:        BoolPtr(false),
		WWWLanOnly:        BoolPtr(false),
		WinboxLanOnly:     BoolPtr(false),
		MgmtWhitelist:     "47.92.194.5|aliyun\n240e:1234::/48|home-v6\nddns.example.com|jump",
	})
	if err != nil {
		t.Fatalf("GenerateSetup with mgmtWhitelist failed: %v", err)
	}
	for _, want := range []string{
		`/ip firewall address-list add address=47.92.194.5 list=mgmt_whitelist comment="aliyun"`,
		`/ip firewall address-list add address=ddns.example.com list=mgmt_whitelist comment="jump"`,
		`/ip firewall filter add action=accept chain=input comment="allow ssh port" dst-port=20000 in-interface-list="WAN" protocol=tcp src-address-list=mgmt_whitelist`,
		`/ip firewall filter add action=accept chain=input comment="allow www port" dst-port=8000 in-interface-list="WAN" protocol=tcp src-address-list=mgmt_whitelist`,
		`/ip firewall filter add action=accept chain=input comment="allow winbox port" dst-port=8291 in-interface-list="WAN" protocol=tcp src-address-list=mgmt_whitelist`,
		`/ipv6 firewall address-list add address=240e:1234::/48 list=mgmt_whitelist comment="home-v6"`,
		`/ipv6 firewall address-list add address=ddns.example.com list=mgmt_whitelist comment="jump"`,
		`/ipv6 firewall filter add action=accept chain=input comment="allow ssh port" dst-port=20000 in-interface-list=!"LAN" protocol=tcp src-address-list=mgmt_whitelist`,
	} {
		if !strings.Contains(res.Script, want) {
			t.Fatalf("expected %q in whitelisted setup:\n%s", want, res.Script)
		}
	}
	if strings.Contains(res.Script, `/ip firewall address-list add address=240e:1234::/48`) {
		t.Fatalf("IPv6 CIDR must not be added to IPv4 address-list:\n%s", res.Script)
	}
	if strings.Contains(res.Script, `/ipv6 firewall address-list add address=47.92.194.5`) {
		t.Fatalf("IPv4 address must not be added to IPv6 address-list:\n%s", res.Script)
	}
	if strings.Contains(res.Script, `action=add-src-to-address-list`) || strings.Contains(res.Script, `src-address-list=!blacklist`) {
		t.Fatalf("brute-force rules should be skipped when mgmtWhitelist is active:\n%s", res.Script)
	}

	// 2. IPv4-only whitelist keeps IPv6 public management ports closed and emits warning.
	v4OnlyRes, err := GenerateSetup(SetupConfig{
		Subnet:            "10.1.1.0/24",
		WanMode:           WanModeDHCP,
		AdminUserPassword: "Str0ng!Pass#2026",
		EnableIPv6:        true,
		SSHLanOnly:        BoolPtr(false),
		WWWLanOnly:        BoolPtr(true),
		WinboxLanOnly:     BoolPtr(true),
		MgmtWhitelist:     "1.2.3.0/24|office",
	})
	if err != nil {
		t.Fatalf("GenerateSetup(IPv4-only whitelist) failed: %v", err)
	}
	if strings.Contains(v4OnlyRes.Script, `/ipv6 firewall filter add action=accept chain=input comment="allow `) {
		t.Fatalf("IPv6-less whitelist must not open IPv6 public management ports:\n%s", v4OnlyRes.Script)
	}
	if !strings.Contains(strings.Join(v4OnlyRes.Warnings, "\n"), "未包含 IPv6") {
		t.Fatalf("expected IPv6-omitted warning, got: %+v", v4OnlyRes.Warnings)
	}

	// 3. IPv6-only whitelist keeps IPv4 WAN management ports closed and emits warning.
	v6OnlyRes, err := GenerateSetup(SetupConfig{
		Subnet:            "10.1.1.0/24",
		WanMode:           WanModeDHCP,
		AdminUserPassword: "Str0ng!Pass#2026",
		EnableIPv6:        true,
		SSHLanOnly:        BoolPtr(false),
		WWWLanOnly:        BoolPtr(true),
		WinboxLanOnly:     BoolPtr(true),
		MgmtWhitelist:     "240e:1234::1",
	})
	if err != nil {
		t.Fatalf("GenerateSetup(IPv6-only whitelist) failed: %v", err)
	}
	if strings.Contains(v6OnlyRes.Script, `comment="allow ssh port" dst-port=20000 in-interface-list="WAN"`) {
		t.Fatalf("IPv4-less whitelist must not open IPv4 WAN ports:\n%s", v6OnlyRes.Script)
	}
	if !strings.Contains(v6OnlyRes.Script, `/ipv6 firewall filter add action=accept chain=input comment="allow ssh port" dst-port=20000 in-interface-list=!"LAN" protocol=tcp src-address-list=mgmt_whitelist`) {
		t.Fatalf("expected IPv6 whitelisted allow rule:\n%s", v6OnlyRes.Script)
	}
	if !strings.Contains(strings.Join(v6OnlyRes.Warnings, "\n"), "未包含 IPv4") {
		t.Fatalf("expected IPv4-omitted warning, got: %+v", v6OnlyRes.Warnings)
	}

	// 4. ModuleServices with whitelist cleans old rules first and supports place-before.
	svcSnip, err := GenerateSetupSnippet(SetupConfig{
		SSHLanOnly:    BoolPtr(false),
		WWWLanOnly:    BoolPtr(true),
		WinboxLanOnly: BoolPtr(true),
		MgmtWhitelist: "1.2.3.4",
	}, SetupSnippetOptions{
		Module:          ModuleServices,
		PlaceBeforeZero: true,
	})
	if err != nil {
		t.Fatalf("ModuleServices with whitelist failed: %v", err)
	}
	for _, want := range []string{
		`/ip firewall filter remove [find chain=input comment~"^(mgmt bruteforce|allow `,
		`/ip firewall address-list remove [find list=mgmt_whitelist]`,
		`/ip firewall address-list add address=1.2.3.4 list=mgmt_whitelist`,
		`comment="allow ssh port" dst-port=20000 in-interface-list="WAN" protocol=tcp src-address-list=mgmt_whitelist place-before=($inFirst->0)`,
	} {
		if !strings.Contains(svcSnip.Script, want) {
			t.Fatalf("ModuleServices whitelist snippet missing %q:\n%s", want, svcSnip.Script)
		}
	}

	// 5. Reject invalid whitelist entries (including malformed dotted-numeric IPv4).
	for _, bad := range []string{"1.2.3.999", "localhost", `bad"host.com`, "10.0.0.1/99"} {
		if _, err := GenerateSetupSnippet(SetupConfig{MgmtWhitelist: bad}, SetupSnippetOptions{Module: ModuleServices}); err == nil {
			t.Fatalf("expected validation error for mgmtWhitelist=%q", bad)
		}
	}

	// 6. .conf round-trip & MergeSetupConfig.
	rendered := RenderUpdatedSetupConfig("", SetupConfig{
		MgmtWhitelist: "1.2.3.4|office\nddns.example.com|home",
	}, true)
	parsed, err := ParseConfig(rendered, true)
	if err != nil {
		t.Fatalf("ParseConfig failed: %v", err)
	}
	merged := MergeSetupConfig(SetupConfig{}, parsed.Setup)
	if merged.MgmtWhitelist != "1.2.3.4|office,ddns.example.com|home" {
		t.Fatalf("unexpected merged MgmtWhitelist: %q", merged.MgmtWhitelist)
	}
}

func TestMgmtModeSwitch(t *testing.T) {
	// 1. Full setup with EnableMgmtModeSwitch=true and defaultMode=whitelist emits both IPv4+IPv6 rule sets and mgmt-mode script.
	res, err := GenerateSetup(SetupConfig{
		Subnet:               "10.1.1.0/24",
		WanMode:              WanModeDHCP,
		AdminUserPassword:    "Str0ng!Pass#2026",
		EnableIPv6:           true,
		SSHLanOnly:           BoolPtr(false),
		WWWLanOnly:           BoolPtr(false),
		WinboxLanOnly:        BoolPtr(false),
		MgmtWhitelist:        "47.92.194.5|aliyun\n240e:1234::/48|home-v6\nddns.example.com|jump",
		EnableMgmtModeSwitch: true,
		MgmtDefaultMode:      "whitelist",
		MgmtGuardBanDuration: "8h",
	})
	if err != nil {
		t.Fatalf("GenerateSetup with EnableMgmtModeSwitch failed: %v", err)
	}
	for _, want := range []string{
		`/ip firewall address-list add address=47.92.194.5 list=mgmt_whitelist comment="aliyun"`,
		`/ip firewall filter add action=accept chain=input comment="allow ssh port [whitelist]" dst-port=20000 in-interface-list="WAN" protocol=tcp src-address-list=mgmt_whitelist` + "\n",
		`/ip firewall filter add action=add-src-to-address-list address-list=blacklist address-list-timeout=8h chain=input comment="mgmt bruteforce -> blacklist" connection-state=new dst-port=20000,8291 in-interface-list="WAN" log=yes log-prefix="blacklist: " protocol=tcp src-address-list=mgmt_stage3 disabled=yes` + "\n",
		`/ip firewall filter add action=accept chain=input comment="allow ssh port [bruteforce]" dst-port=20000 in-interface-list="WAN" protocol=tcp src-address-list=!blacklist disabled=yes` + "\n",
		`/ip firewall filter add action=accept chain=input comment="allow www port [bruteforce]" dst-port=8000 in-interface-list="WAN" protocol=tcp disabled=yes` + "\n",
		`/ipv6 firewall filter add action=accept chain=input comment="allow ssh port [whitelist]" dst-port=20000 in-interface-list=!"LAN" protocol=tcp src-address-list=mgmt_whitelist` + "\n",
		`/ipv6 firewall filter add action=accept chain=input comment="allow ssh port [bruteforce]" dst-port=20000 in-interface-list=!"LAN" protocol=tcp disabled=yes` + "\n",
		`/system script add name="mgmt-mode"`,
		`:global mgmtMode \"whitelist\"; /system script run mgmt-mode`,
		`:global mgmtMode \"bruteforce\"; /system script run mgmt-mode`,
		`:global mgmtMode \"hybrid\"; /system script run mgmt-mode`,
		`/ipv6 firewall filter enable`,
		`:global mgmtMode "whitelist"`,
	} {
		if !strings.Contains(res.Script, want) {
			t.Fatalf("expected %q in dual-mode setup:\n%s", want, res.Script)
		}
	}

	// 2. ModuleServices with PlaceBeforeZero=true and MgmtDefaultMode=bruteforce disables whitelist rules initially.
	snip, err := GenerateSetupSnippet(SetupConfig{
		SSHLanOnly:           BoolPtr(false),
		WWWLanOnly:           BoolPtr(true),
		WinboxLanOnly:        BoolPtr(false),
		MgmtWhitelist:        "1.2.3.4|office",
		EnableMgmtModeSwitch: true,
		MgmtDefaultMode:      "bruteforce",
		MgmtGuardBanDuration: "8h",
	}, SetupSnippetOptions{
		Module:          ModuleServices,
		PlaceBeforeZero: true,
	})
	if err != nil {
		t.Fatalf("ModuleServices dual-mode snippet failed: %v", err)
	}
	for _, want := range []string{
		`/system script remove [find name="mgmt-mode"]`,
		`comment="allow ssh port [whitelist]" dst-port=20000 in-interface-list="WAN" protocol=tcp src-address-list=mgmt_whitelist disabled=yes place-before=($inFirst->0)`,
		`comment="mgmt bruteforce -> blacklist" connection-state=new dst-port=20000,8291 in-interface-list="WAN" log=yes log-prefix="blacklist: " protocol=tcp src-address-list=mgmt_stage3 place-before=($inFirst->0)`,
		`comment="allow ssh port [bruteforce]" dst-port=20000 in-interface-list="WAN" protocol=tcp src-address-list=!blacklist place-before=($inFirst->0)`,
		`/system script add name="mgmt-mode"`,
		`:global mgmtMode "bruteforce"`,
	} {
		if !strings.Contains(snip.Script, want) {
			t.Fatalf("ModuleServices dual-mode snippet missing %q:\n%s", want, snip.Script)
		}
	}

	// 3. Validation errors for invalid switch configurations.
	if _, err := GenerateSetupSnippet(SetupConfig{
		SSHLanOnly:           BoolPtr(false),
		EnableMgmtModeSwitch: true,
	}, SetupSnippetOptions{Module: ModuleServices}); err == nil {
		t.Fatal("expected error when EnableMgmtModeSwitch=true with empty MgmtWhitelist")
	}
	if _, err := GenerateSetupSnippet(SetupConfig{
		SSHLanOnly:           BoolPtr(false),
		MgmtWhitelist:        "1.2.3.4",
		EnableMgmtModeSwitch: true,
		MgmtDefaultMode:      "invalid",
	}, SetupSnippetOptions{Module: ModuleServices}); err == nil {
		t.Fatal("expected error for invalid MgmtDefaultMode")
	}
	if _, err := GenerateSetupSnippet(SetupConfig{
		SSHLanOnly:                BoolPtr(false),
		MgmtWhitelist:             "1.2.3.4",
		EnableMgmtModeSwitch:      true,
		EnableMgmtBruteForceGuard: BoolPtr(false),
	}, SetupSnippetOptions{Module: ModuleServices}); err == nil {
		t.Fatal("expected error when EnableMgmtBruteForceGuard=false with EnableMgmtModeSwitch=true")
	}

	// 4. .conf round-trip & MergeSetupConfig.
	rendered := RenderUpdatedSetupConfig("", SetupConfig{
		MgmtWhitelist:        "1.2.3.4|office",
		EnableMgmtModeSwitch: true,
		MgmtDefaultMode:      "bruteforce",
	}, true)
	parsed, err := ParseConfig(rendered, true)
	if err != nil {
		t.Fatalf("ParseConfig failed: %v", err)
	}
	if !parsed.Setup.EnableMgmtModeSwitch || parsed.Setup.MgmtDefaultMode != "bruteforce" {
		t.Fatalf("unexpected parsed switch fields: %+v", parsed.Setup)
	}
	merged := MergeSetupConfig(SetupConfig{}, parsed.Setup)
	if !merged.EnableMgmtModeSwitch || merged.MgmtDefaultMode != "bruteforce" {
		t.Fatalf("unexpected merged switch fields: %+v", merged)
	}
}
