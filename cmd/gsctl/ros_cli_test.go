package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"git-ssh-studio/internal/paths"
)

func TestExecuteROSPortMappingAndSetupDefaultsToSameDirConfig(t *testing.T) {
	home := t.TempDir()
	p, err := paths.Discover(home)
	if err != nil {
		t.Fatal(err)
	}

	cfgContent := `gateway=10.1.1.1
subnet=10.1.1.0/24
bridge=br-lan
wan=pppoe-out1
hairpinTag=HairpinNAT
addressList=pub_ip
mappings=(
"tcp|2200|10.1.1.33|22|socks33 ssh"
)
`
	if err := os.MkdirAll(filepath.Dir(p.ROSConfigFile), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p.ROSConfigFile, []byte(cfgContent), 0o600); err != nil {
		t.Fatal(err)
	}

	var pmOut, pmErr bytes.Buffer
	if err := executeROS([]string{"port-mapping"}, p, &pmOut, &pmErr, strings.NewReader("")); err != nil {
		t.Fatalf("executeROS port-mapping failed: %v", err)
	}
	if !strings.Contains(pmOut.String(), `dst-port=2200 to-addresses=10.1.1.33 to-ports=22 comment="socks33 ssh"`) {
		t.Fatalf("unexpected port-mapping output:\n%s", pmOut.String())
	}

	var setupOut, setupErr bytes.Buffer
	err = executeROS([]string{
		"setup",
		"--admin-user-password", "admin123",
		"--pppoe-user", "pppoe1",
		"--pppoe-password", "pppoepass",
	}, p, &setupOut, &setupErr, strings.NewReader(""))
	if err != nil {
		t.Fatalf("executeROS setup failed: %v", err)
	}
	if !strings.Contains(setupOut.String(), `/ip address add address=10.1.1.1/24 interface="br-lan"`) {
		t.Fatalf("expected setup to read subnet from default config:\n%s", setupOut.String())
	}

	tmplPath := filepath.Join(home, "ros-setup.conf")
	var tmplOut, tmplErr bytes.Buffer
	if err := executeROS([]string{"config-template", tmplPath}, p, &tmplOut, &tmplErr, strings.NewReader("")); err != nil {
		t.Fatalf("executeROS config-template failed: %v", err)
	}
	if _, err := os.Stat(tmplPath); err != nil {
		t.Fatalf("expected template file to be created: %v", err)
	}

	// Verify DHCP WAN + FastTrack + IPv6 via CLI flags without PPPoE credentials.
	var dhcpOut, dhcpErr bytes.Buffer
	err = executeROS([]string{
		"setup",
		"--wan-mode", "dhcp",
		"--admin-user-password", "admin123",
		"--enable-fasttrack",
		"--enable-ipv6",
	}, p, &dhcpOut, &dhcpErr, strings.NewReader(""))
	if err != nil {
		t.Fatalf("executeROS setup (dhcp+ipv6) failed: %v", err)
	}
	if !strings.Contains(dhcpOut.String(), `/ip dhcp-client add`) || !strings.Contains(dhcpOut.String(), `defconf: fasttrack6`) {
		t.Fatalf("unexpected dhcp+ipv6 CLI output:\n%s", dhcpOut.String())
	}
}
