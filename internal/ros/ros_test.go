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
dynWanTag=dynWanDNAT
hairpinTag=HairpinNAT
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

	// Single port with default toPorts = dstPort
	if !strings.Contains(res.Script, `/ip firewall nat add chain=dstnat action=dst-nat protocol=udp dst-address-list=pub_ip dst-port=51820 to-addresses=10.1.1.33 to-ports=51820 comment="wireguard"`) {
		t.Fatalf("missing wireguard dstnat:\n%s", res.Script)
	}
	// Single port with distinct toPorts
	if !strings.Contains(res.Script, `/ip firewall nat add chain=srcnat action=masquerade protocol=tcp src-address=10.1.1.0/24 out-interface=br-lan dst-address=10.1.1.33 dst-port=22 comment="socks33 ssh HairpinNAT"`) {
		t.Fatalf("missing socks33 srcnat:\n%s", res.Script)
	}
	// Multi-port omits to-ports and uses dst-port
	if !strings.Contains(res.Script, `/ip firewall nat add chain=dstnat action=dst-nat protocol=tcp dst-address-list=pub_ip dst-port=50000-51000 to-addresses=10.1.1.33 comment="frps tcp"`) {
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
	if !strings.Contains(singleRes.Script, `comment="socks33 ssh"`) {
		t.Fatalf("single-rule preview missing rule:\n%s", singleRes.Script)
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
	if !strings.Contains(res.Script, `:global setup do={`) || !strings.HasSuffix(res.Script, "$setup\n") {
		t.Fatalf("missing setup wrapper:\n%s", res.Script)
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
