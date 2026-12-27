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
// Switching the firewall off must drop the whole managed chain, never leave "drop other traffic" without its accepts.
// Rules re-added by standalone modules must land where the full setup puts them, not after the tail drop.
// Option 121 embeds the gateway, so a LAN change must refresh bypass routes already present on the router.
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
