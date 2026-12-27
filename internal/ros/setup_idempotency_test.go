package ros

import (
	"strings"
	"testing"
)

func mustSnippet(t *testing.T, cfg SetupConfig, module string) *SetupSnippetResult {
	t.Helper()
	res, err := GenerateSetupSnippet(cfg, SetupSnippetOptions{Module: module})
	if err != nil {
		t.Fatalf("GenerateSetupSnippet(%s) failed: %v", module, err)
	}
	return res
}

func assertContains(t *testing.T, script string, wants ...string) {
	t.Helper()
	for _, want := range wants {
		if !strings.Contains(script, want) {
			t.Fatalf("missing %q in:\n%s", want, script)
		}
	}
}

func assertNotContains(t *testing.T, script string, unwanted ...string) {
	t.Helper()
	for _, s := range unwanted {
		if strings.Contains(script, s) {
			t.Fatalf("unexpected %q in:\n%s", s, script)
		}
	}
}

// RouterOS before 7.25 redials on every pppoe-client set, so the set must be guarded by a comparison.
func TestWANSnippetSkipsUnchangedInterface(t *testing.T) {
	cfg := SetupConfig{WanMode: WanModePPPoE, PPPoEUser: "u", PPPoEPassword: `p$1"x`}
	script := mustSnippet(t, cfg, ModuleWAN).Script
	assertContains(t, script,
		`[/interface pppoe-client get $c password] != "p\$1\"x"`,
		`[/interface pppoe-client get $c interface] != "ether1.wan"`,
		`[/interface pppoe-client get $c comment] != "ros-setup: wan") do={`,
	)
	assertNotContains(t, script, `get $c profile]`)

	cfg.EnableCFDDNS = true
	assertContains(t, mustSnippet(t, cfg, ModuleWAN).Script, `[/interface pppoe-client get $c profile] != "pppoe-cf-ddns") do={`)

	assertContains(t, mustSnippet(t, SetupConfig{WanMode: WanModeDHCP}, ModuleWAN).Script,
		`:if ([/ip dhcp-client get $d disabled] ||`)
}

// Switching the firewall off must drop the whole managed chain, never leave "drop other traffic" without its accepts.
func TestFirewallSnippetDisabledRemovesManagedRules(t *testing.T) {
	res := mustSnippet(t, SetupConfig{EnableFirewall: BoolPtr(false), EnableFastTrack: BoolPtr(false)}, ModuleFirewall)
	assertContains(t, res.Script,
		`|drop other traffic)"]`,
		`/ip firewall filter remove [find chain=forward comment~"^defconf: (fasttrack|accept established,related,untracked|drop invalid|drop all from WAN not DSTNATed)"]`,
	)
	assertNotContains(t, res.Script, `/ip firewall filter add`)
	assertContains(t, strings.Join(res.Warnings, "\n"), "IPv4 防火墙已关闭")

	full, err := GenerateSetup(SetupConfig{WanMode: WanModeDHCP, AdminUserPassword: "secret", EnableFirewall: BoolPtr(false)})
	if err != nil {
		t.Fatalf("GenerateSetup failed: %v", err)
	}
	assertNotContains(t, full.Script, `drop other traffic`)
}

// Rules re-added by standalone modules must land where the full setup puts them, not after the tail drop.
func TestStandaloneRulesKeepSetupOrder(t *testing.T) {
	assertContains(t, mustSnippet(t, SetupConfig{}, ModuleServices).Script,
		`:local inFirst [/ip firewall filter find chain=input comment="drop other traffic"]`,
		`comment="allow ssh port" dst-port=20000 in-interface-list="WAN" protocol=tcp src-address-list=!blacklist place-before=($inFirst->0)`,
	)
	ft, err := GenerateSetupSnippet(SetupConfig{}, SetupSnippetOptions{Module: ModuleFastTrack, IncludeIPv6FT: true})
	if err != nil {
		t.Fatalf("fasttrack snippet failed: %v", err)
	}
	assertContains(t, ft.Script,
		`:local ftFirst [/ip firewall filter find chain=forward comment~"^defconf: drop "]`,
		`:local ft6First [/ipv6 firewall filter find chain=forward comment="defconf: accept established,related,untracked"]`,
	)
}

// Option 121 embeds the gateway, so a LAN change must refresh bypass routes already present on the router.
func TestLanDHCPSnippetResyncsBypassRoutes(t *testing.T) {
	cfg := SetupConfig{
		Subnet:    "10.9.0.0/24",
		LanRoutes: []LanRouteConfig{{DstAddress: "10.2.0.0/16", Gateway: "10.9.0.5"}},
	}
	script := mustSnippet(t, cfg, ModuleLanDHCP).Script
	guard := `:if ([:len [/ip dhcp-server option find name="opt121-lan-routes"]] > 0 ||`
	assertContains(t, script, guard,
		`value=0x000a090001100a020a090005`,
		`/ip dhcp-server network set [find address="10.9.0.0/24"] dhcp-option="opt121-lan-routes"`,
		`src-address=10.9.0.0/24 dst-address=10.2.0.0/16`,
	)
	if strings.Index(script, guard) < strings.Index(script, `/ip dhcp-server network add`) {
		t.Fatalf("bypass routes must be rebuilt after the DHCP network:\n%s", script)
	}

	cfg.LanRoutes = nil
	res := mustSnippet(t, cfg, ModuleLanDHCP)
	assertNotContains(t, res.Script, `dhcp-option`)
	assertContains(t, strings.Join(res.Warnings, "\n"), "Option 121")
}

func TestSSHSnippetReplacesOnlyManagedKeys(t *testing.T) {
	const key = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIPoOn/tPTn3r+x28Th+INZk198ML7EY6miJ8RCNBHoRT"
	const add = `/user ssh-keys add user="userxx1" key="` + key

	for _, tc := range []struct{ pubKey, comment, wantAdd string }{
		{key + " key-a", "", add + ` ros-setup: key-a"`},
		{key + " key-a", "laptop", add + ` ros-setup: laptop"`},
		{key + " key-a", "ros-setup: laptop", add + ` ros-setup: laptop"`},
		{key, "", add + ` ros-setup:"`},
	} {
		script := mustSnippet(t, SetupConfig{SSHPublicKey: tc.pubKey, SSHKeyComment: tc.comment}, ModuleSSH).Script
		assertContains(t, script, tc.wantAdd,
			`:local old [/user ssh-keys find user="userxx1" info~"^ros-setup:"]`,
			`[:pick [/user ssh-keys get $k fingerprint] 0 50] = "SHA256:48QtUq91uGygCbgPC/hGmTNRHYgiBpA6GyEleDw6Jxg"`,
		)
		if strings.Index(script, `ssh-keys add`) > strings.Index(script, `ssh-keys remove`) {
			t.Fatalf("old keys must be removed only after the new key is added:\n%s", script)
		}
	}
}

// The full setup creates its administrator, which RouterOS rejects for the built-in admin account.
func TestFullSetupRejectsBuiltinAdmin(t *testing.T) {
	cfg := SetupConfig{WanMode: WanModeDHCP, AdminUser: " admin ", AdminUserPassword: "secret"}
	if _, err := GenerateSetup(cfg); err == nil || !strings.Contains(err.Error(), "admin") {
		t.Fatalf("expected the built-in admin to be rejected, got: %v", err)
	}
	cfg.AdminUser = "Admin"
	if _, err := GenerateSetup(cfg); err != nil {
		t.Fatalf("RouterOS user names are case-sensitive, Admin must be accepted: %v", err)
	}
}

// Snippets run on live routers, where admin may be the account in use: update it and never disable it.
func TestAdminSnippetUpdatesBuiltinAdmin(t *testing.T) {
	for _, disable := range []bool{true, false} {
		res := mustSnippet(t, SetupConfig{AdminUser: "admin", AdminUserPassword: "secret", DisableDefaultAdmin: BoolPtr(disable)}, ModuleAdmin)
		assertContains(t, res.Script, `/user set ($u->0) password="secret" group=full disabled=no`)
		assertNotContains(t, res.Script, `/user disable`)
		assertContains(t, strings.Join(res.Warnings, "\n"), "修改现有 admin 的密码")
	}
}

// PPP on-up runs with limited permissions since RouterOS 7.25 and must not read /system script environment.
func TestCFDDNSScriptsRunFromLimitedContext(t *testing.T) {
	script := mustSnippet(t, SetupConfig{WanMode: WanModePPPoE, CFDDNSDomain: "home.example.com"}, ModuleCFDDNS).Script
	assertNotContains(t, script, `environment`)
	for _, name := range []string{"cf-ddns-env", "ddns-cf-core", "ddns-cf-fast", "ddns-cf-sync"} {
		assertContains(t, script, `/system script add name="`+name+`" dont-require-permissions=yes`)
	}
	assertContains(t, script,
		`source="/system script run \"ddns-cf-core\"\n:global cfDdnsRun\n`,
		`/system script run \"cf-ddns-env\"`,
	)
}
