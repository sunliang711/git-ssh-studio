package ros

import (
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestOneTimeDropLifecycle(t *testing.T) {
	var dm DropManager

	// Reject empty script.
	if _, err := dm.Start(StartOneTimeDropRequest{Script: "   "}); err == nil {
		t.Fatal("expected error for empty script")
	}

	const sampleScript = ":log info \"hello one-time drop\"\n"
	st, err := dm.Start(StartOneTimeDropRequest{
		Script:     sampleScript,
		Filename:   "setup.rsc",
		TTLSeconds: 60,
	})
	if err != nil {
		t.Fatalf("Start failed: %v", err)
	}
	if !st.Active || st.Status != "active" || st.Port <= 0 || len(st.URLs) == 0 {
		t.Fatalf("unexpected start status: %+v", st)
	}
	if !strings.Contains(st.ResetCmd, "run-after-reset=setup.rsc") {
		t.Fatalf("unexpected reset cmd: %s", st.ResetCmd)
	}

	// Build a loopback URL with the same token path for reliable local testing.
	parts := strings.SplitN(st.URLs[0].URL, "/fetch/", 2)
	if len(parts) != 2 {
		t.Fatalf("unexpected drop URL: %s", st.URLs[0].URL)
	}
	base := "http://127.0.0.1" + st.URLs[0].URL[strings.LastIndex(st.URLs[0].URL, ":"):strings.Index(st.URLs[0].URL, "/fetch/")]
	validURL := base + "/fetch/" + parts[1]
	wrongURL := base + "/fetch/deadbeef/setup.rsc"

	client := &http.Client{Timeout: 2 * time.Second}

	// Wrong token must return 404 without consuming the drop.
	respWrong, err := client.Get(wrongURL)
	if err != nil {
		t.Fatalf("wrong URL request failed: %v", err)
	}
	_ = respWrong.Body.Close()
	if respWrong.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 for wrong token, got %d", respWrong.StatusCode)
	}

	// First valid GET succeeds with exact content.
	resp1, err := client.Get(validURL)
	if err != nil {
		t.Fatalf("first valid GET failed: %v", err)
	}
	body, err := io.ReadAll(resp1.Body)
	_ = resp1.Body.Close()
	if err != nil {
		t.Fatalf("read body failed: %v", err)
	}
	if resp1.StatusCode != http.StatusOK || string(body) != sampleScript {
		t.Fatalf("unexpected response: status=%d body=%q", resp1.StatusCode, string(body))
	}

	// Wait briefly for single-use shutdown.
	time.Sleep(300 * time.Millisecond)

	cur := dm.Status()
	if cur.Active || cur.Status != "fetched" {
		t.Fatalf("expected fetched inactive status, got %+v", cur)
	}
	if len(cur.URLs) != 0 {
		t.Fatalf("expected fetched URLs cleared, got %+v", cur.URLs)
	}
	if cur.FetchedAt == "" || !strings.Contains(cur.ResetCmd, "run-after-reset=setup.rsc") {
		t.Fatalf("expected fetched_at and reset_cmd preserved after fetch, got %+v", cur)
	}

	// Second GET must fail (listener closed or 410).
	if resp2, err := client.Get(validURL); err == nil {
		_ = resp2.Body.Close()
		if resp2.StatusCode == http.StatusOK {
			t.Fatal("second GET must not succeed with 200 OK")
		}
	}

	// Revoke lifecycle clears URLs and ResetCmd.
	if _, err := dm.Start(StartOneTimeDropRequest{Script: sampleScript, TTLSeconds: 60}); err != nil {
		t.Fatalf("second Start failed: %v", err)
	}
	rev := dm.Revoke()
	if rev.Active || rev.Status != "revoked" || len(rev.URLs) != 0 || rev.ResetCmd != "" {
		t.Fatalf("expected revoked status with cleared URLs and ResetCmd, got %+v", rev)
	}

	// Expire lifecycle clears URLs and ResetCmd.
	if _, err := dm.Start(StartOneTimeDropRequest{Script: sampleScript, TTLSeconds: 60}); err != nil {
		t.Fatalf("third Start failed: %v", err)
	}
	dm.mu.Lock()
	expTarget := dm.current
	dm.mu.Unlock()
	dm.markExpired(expTarget)
	exp := dm.Status()
	if exp.Active || exp.Status != "expired" || len(exp.URLs) != 0 || exp.ResetCmd != "" {
		t.Fatalf("expected expired status with cleared URLs and ResetCmd, got %+v", exp)
	}
}

func TestValidateSSHAlias(t *testing.T) {
	for _, ok := range []string{"shros", "lab-chr.local", "root@10.1.1.1", "router_01"} {
		if got, err := ValidateSSHAlias(ok); err != nil || got != ok {
			t.Fatalf("expected alias %q valid, got %q err=%v", ok, got, err)
		}
	}
	for _, bad := range []string{"", "   ", "-oProxyCommand=id", "shros; rm -rf /", "foo bar"} {
		if _, err := ValidateSSHAlias(bad); err == nil {
			t.Fatalf("expected alias %q rejected", bad)
		}
	}
}
