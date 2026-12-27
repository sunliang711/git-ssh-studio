package server

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"git-ssh-studio/internal/paths"
)

func TestServerSecurityAndEndpoints(t *testing.T) {
	home := t.TempDir()
	sshDir := filepath.Join(home, ".ssh")
	if err := os.MkdirAll(sshDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(home, ".gitconfig"), []byte("[user]\n\tname = demo\n\temail = demo@example.com\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(sshDir, "config"), []byte("Include ~/.ssh/config.local\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	p, err := paths.Discover(home)
	if err != nil {
		t.Fatal(err)
	}
	app := NewApp(p)
	h := app.Handler()

	// 1. Reject non-local Host header (DNS rebinding guard).
	reqBadHost := httptest.NewRequest(http.MethodGet, "http://evil.com/api/doctor", nil)
	reqBadHost.Host = "evil.com"
	recBadHost := httptest.NewRecorder()
	h.ServeHTTP(recBadHost, reqBadHost)
	if recBadHost.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for evil Host, got %d", recBadHost.Code)
	}

	// 2. Reject cross-origin POST.
	body, _ := json.Marshal(map[string]any{"input": "https://github.com/a/b"})
	reqBadOrigin := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:17890/api/git/simulate", bytes.NewReader(body))
	reqBadOrigin.Header.Set("Origin", "https://attacker.example")
	recBadOrigin := httptest.NewRecorder()
	h.ServeHTTP(recBadOrigin, reqBadOrigin)
	if recBadOrigin.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for evil Origin, got %d", recBadOrigin.Code)
	}

	// 3. Valid GET /api/doctor & GET /api/git & GET /api/ssh & GET /api/tunnels.
	for _, ep := range []string{"/healthz", "/api/doctor", "/api/git", "/api/ssh", "/api/tunnels", "/api/backups"} {
		req := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:17890"+ep, nil)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("GET %s returned %d: %s", ep, rec.Code, rec.Body.String())
		}
	}

	// 3b. Dry-run generic POST /api/git/config.
	gitCfgPayload, _ := json.Marshal(map[string]any{
		"ops": []map[string]any{
			{"action": "set", "section": "init", "key": "defaultBranch", "value": "main"},
		},
		"dry_run": true,
	})
	reqGitCfg := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:17890/api/git/config", bytes.NewReader(gitCfgPayload))
	reqGitCfg.Header.Set("Origin", "http://127.0.0.1:17890")
	recGitCfg := httptest.NewRecorder()
	h.ServeHTTP(recGitCfg, reqGitCfg)
	if recGitCfg.Code != http.StatusOK {
		t.Fatalf("POST /api/git/config dry_run failed: %d %s", recGitCfg.Code, recGitCfg.Body.String())
	}

	// 4. Dry-run SSH host creation defaults to ~/.ssh/config.local.
	sshPayload, _ := json.Marshal(map[string]any{
		"target_file": p.DefaultLocalSSHConfig,
		"aliases":     []string{"sandbox"},
		"options": []map[string]string{
			{"key": "HostName", "value": "10.0.0.5"},
			{"key": "User", "value": "dev"},
		},
		"dry_run": true,
	})
	reqSSH := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:17890/api/ssh/hosts", bytes.NewReader(sshPayload))
	reqSSH.Header.Set("Origin", "http://127.0.0.1:17890")
	recSSH := httptest.NewRecorder()
	h.ServeHTTP(recSSH, reqSSH)
	if recSSH.Code != http.StatusOK {
		t.Fatalf("POST /api/ssh/hosts dry_run failed: %d %s", recSSH.Code, recSSH.Body.String())
	}

	// 5. RouterOS endpoints: POST /api/ros/port-mapping, POST /api/ros/setup, POST /api/ros/setup/snippet.
	pmPayload, _ := json.Marshal(map[string]any{
		"port_mapping": map[string]any{
			"gateway":      "10.1.1.1",
			"subnet":       "10.1.1.0/24",
			"bridge":       "br-lan",
			"wan":          "pppoe-out1",
			"hairpin_tag":  "HairpinNAT",
			"address_list": "pub_ip",
			"mappings": []map[string]string{
				{
					"protocol":     "tcp",
					"dst_port":     "2200",
					"to_addresses": "10.1.1.33",
					"to_ports":     "22",
					"comment":      "ssh",
				},
			},
		},
	})
	reqROSPM := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:17890/api/ros/port-mapping", bytes.NewReader(pmPayload))
	reqROSPM.Header.Set("Origin", "http://127.0.0.1:17890")
	recROSPM := httptest.NewRecorder()
	h.ServeHTTP(recROSPM, reqROSPM)
	if recROSPM.Code != http.StatusOK || !bytes.Contains(recROSPM.Body.Bytes(), []byte(`"rule_count":1`)) {
		t.Fatalf("POST /api/ros/port-mapping failed: %d %s", recROSPM.Code, recROSPM.Body.String())
	}

	setupPayload, _ := json.Marshal(map[string]any{
		"setup": map[string]string{
			"admin_user_password": "secret",
			"pppoe_user":          "user1",
			"pppoe_password":      "pass1",
		},
		"include_port_mapping": true,
		"port_mapping": map[string]any{
			"subnet":       "10.1.0.0/24",
			"bridge":       "br-lan",
			"address_list": "pub_ip",
			"mappings": []map[string]string{
				{
					"protocol":     "tcp",
					"dst_port":     "8443",
					"to_addresses": "10.1.0.20",
					"to_ports":     "443",
					"comment":      "nas",
				},
			},
		},
	})
	reqROSSetup := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:17890/api/ros/setup", bytes.NewReader(setupPayload))
	reqROSSetup.Header.Set("Origin", "http://127.0.0.1:17890")
	recROSSetup := httptest.NewRecorder()
	h.ServeHTTP(recROSSetup, reqROSSetup)
	if recROSSetup.Code != http.StatusOK || !bytes.Contains(recROSSetup.Body.Bytes(), []byte(`"port_mapping_count":1`)) {
		t.Fatalf("POST /api/ros/setup failed: %d %s", recROSSetup.Code, recROSSetup.Body.String())
	}

	snippetPayload, _ := json.Marshal(map[string]any{
		"setup": map[string]any{
			"wan_mode":         "pppoe",
			"pppoe_name":       "pppoe-out1",
			"br_name":          "br-lan",
			"enable_fasttrack": true,
		},
		"options": map[string]any{
			"module":           "ipv6",
			"cleanup_existing": true,
		},
	})
	reqROSSnippet := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:17890/api/ros/setup/snippet", bytes.NewReader(snippetPayload))
	reqROSSnippet.Header.Set("Origin", "http://127.0.0.1:17890")
	recROSSnippet := httptest.NewRecorder()
	h.ServeHTTP(recROSSnippet, reqROSSnippet)
	if recROSSnippet.Code != http.StatusOK {
		t.Fatalf("POST /api/ros/setup/snippet failed: %d %s", recROSSnippet.Code, recROSSnippet.Body.String())
	}
	if !bytes.Contains(recROSSnippet.Body.Bytes(), []byte("dhcpv6Client")) {
		t.Fatalf("unexpected snippet body: %s", recROSSnippet.Body.String())
	}

	// 6. SSH known_hosts conflict scan & clean endpoints.
	reqScan := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:17890/api/ssh/known-hosts/scan", nil)
	reqScan.Header.Set("Origin", "http://127.0.0.1:17890")
	recScan := httptest.NewRecorder()
	h.ServeHTTP(recScan, reqScan)
	if recScan.Code != http.StatusOK {
		t.Fatalf("POST /api/ssh/known-hosts/scan failed: %d %s", recScan.Code, recScan.Body.String())
	}
	if !bytes.Contains(recScan.Body.Bytes(), []byte(`"conflicts":[]`)) {
		t.Fatalf("expected empty conflicts array, got: %s", recScan.Body.String())
	}

	badCleanPayload, _ := json.Marshal(map[string]string{
		"host": "127.0.0.1",
		"port": "22",
		"file": "/etc/passwd",
	})
	reqBadClean := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:17890/api/ssh/known-hosts/clean", bytes.NewReader(badCleanPayload))
	reqBadClean.Header.Set("Origin", "http://127.0.0.1:17890")
	recBadClean := httptest.NewRecorder()
	h.ServeHTTP(recBadClean, reqBadClean)
	if recBadClean.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid known_hosts path, got %d", recBadClean.Code)
	}

	// 7. ROS profiles & work_dir endpoints.
	workDirPayload, _ := json.Marshal(map[string]any{
		"work_dir": "~/Dropbox/ros-profiles-test",
	})
	reqWorkDir := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:17890/api/ros/profiles/work-dir", bytes.NewReader(workDirPayload))
	reqWorkDir.Header.Set("Origin", "http://127.0.0.1:17890")
	recWorkDir := httptest.NewRecorder()
	h.ServeHTTP(recWorkDir, reqWorkDir)
	if recWorkDir.Code != http.StatusOK {
		t.Fatalf("POST /api/ros/profiles/work-dir failed: %d %s", recWorkDir.Code, recWorkDir.Body.String())
	}
	if !bytes.Contains(recWorkDir.Body.Bytes(), []byte(`"is_custom_work_dir":true`)) ||
		!bytes.Contains(recWorkDir.Body.Bytes(), []byte(`"display_work_dir":"~/Dropbox/ros-profiles-test"`)) {
		t.Fatalf("unexpected work-dir response: %s", recWorkDir.Body.String())
	}

	for _, step := range []struct {
		path string
		body map[string]any
		code int
		want string
	}{
		{"/api/ros/profiles", map[string]any{"name": "old-box", "setup": map[string]any{}}, http.StatusOK, `"name":"old-box"`},
		{"/api/ros/profiles", map[string]any{
			"name":     "unified-box",
			"password": "box-secret-password",
			"setup":    map[string]any{"subnet": "10.1.0.0/24"},
			"port_mapping": map[string]any{
				"subnet":       "10.1.0.0/24",
				"bridge":       "br-lan",
				"address_list": "pub_ip",
				"mappings": []map[string]string{
					{"protocol": "tcp", "dst_port": "8080", "to_addresses": "10.1.0.10", "to_ports": "80", "comment": "web"},
				},
			},
		}, http.StatusOK, `"port_mapping_count":1`},
		{"/api/ros/profiles/unlock", map[string]any{"name": "unified-box", "password": "box-secret-password"}, http.StatusOK, `"dst_port":"8080"`},
		{"/api/ros/profiles", map[string]any{"name": "taken", "setup": map[string]any{}}, http.StatusOK, `"name":"taken"`},
		{"/api/ros/profiles/rename", map[string]any{"name": "old-box", "new_name": "taken"}, http.StatusConflict, "taken"},
		{"/api/ros/profiles/rename", map[string]any{"name": "missing", "new_name": "x"}, http.StatusNotFound, "missing"},
		{"/api/ros/profiles/rename", map[string]any{"name": "old-box", "new_name": "new-box"}, http.StatusOK, `"name":"new-box"`},
	} {
		payload, _ := json.Marshal(step.body)
		req := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:17890"+step.path, bytes.NewReader(payload))
		req.Header.Set("Origin", "http://127.0.0.1:17890")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != step.code || !bytes.Contains(rec.Body.Bytes(), []byte(step.want)) {
			t.Fatalf("POST %s %v: got %d %s", step.path, step.body, rec.Code, rec.Body.String())
		}
	}

	// 8. Directory browser & mkdir endpoints.
	mkdirPayload, _ := json.Marshal(map[string]string{
		"parent_dir": "~/Dropbox/ros-profiles-test",
		"name":       "sub-lab",
	})
	reqMkdir := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:17890/api/fs/mkdir", bytes.NewReader(mkdirPayload))
	reqMkdir.Header.Set("Origin", "http://127.0.0.1:17890")
	recMkdir := httptest.NewRecorder()
	h.ServeHTTP(recMkdir, reqMkdir)
	if recMkdir.Code != http.StatusOK {
		t.Fatalf("POST /api/fs/mkdir failed: %d %s", recMkdir.Code, recMkdir.Body.String())
	}

	reqDirs := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:17890/api/fs/dirs?path=~/Dropbox/ros-profiles-test", nil)
	recDirs := httptest.NewRecorder()
	h.ServeHTTP(recDirs, reqDirs)
	if recDirs.Code != http.StatusOK || !bytes.Contains(recDirs.Body.Bytes(), []byte(`"sub-lab"`)) {
		t.Fatalf("GET /api/fs/dirs failed: %d %s", recDirs.Code, recDirs.Body.String())
	}

	p.PickDirFunc = func(_ context.Context, startDir, _ string) (string, bool, bool, string) {
		return filepath.Join(home, "Dropbox", "ros-profiles-test", "sub-lab"), false, true, ""
	}
	pickPayload, _ := json.Marshal(map[string]string{"initial_path": "~/Dropbox/ros-profiles-test"})
	reqPick := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:17890/api/fs/pick-dir", bytes.NewReader(pickPayload))
	reqPick.Header.Set("Origin", "http://127.0.0.1:17890")
	recPick := httptest.NewRecorder()
	h.ServeHTTP(recPick, reqPick)
	if recPick.Code != http.StatusOK || !bytes.Contains(recPick.Body.Bytes(), []byte(`"display_path":"~/Dropbox/ros-profiles-test/sub-lab"`)) {
		t.Fatalf("POST /api/fs/pick-dir failed: %d %s", recPick.Code, recPick.Body.String())
	}
}

// A machine without Git or SSH config must still return [] (never null) for list fields,
// otherwise the web UI crashes on the first .length / .map call.
func TestOverviewListsAreNeverNullOnEmptyHome(t *testing.T) {
	p, err := paths.Discover(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	h := NewApp(p).Handler()

	for _, ep := range []string{"/api/git", "/api/ssh"} {
		req := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:17890"+ep, nil)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("GET %s returned %d: %s", ep, rec.Code, rec.Body.String())
		}
		var body map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		for field, value := range body {
			if value == nil {
				t.Errorf("GET %s: field %q is null, want an empty list", ep, field)
			}
		}
	}
}

func TestServerListenHostSecurity(t *testing.T) {
	p, err := paths.Discover(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}

	// Specific non-loopback host: allows that host and loopback, rejects unrelated Host and cross-origin POST.
	appLAN := NewApp(p)
	appLAN.ListenHost = "192.168.1.50"
	hLAN := appLAN.Handler()

	for _, tc := range []struct {
		name   string
		method string
		host   string
		origin string
		want   int
	}{
		{"lan get", http.MethodGet, "192.168.1.50:17890", "", http.StatusOK},
		{"loopback get", http.MethodGet, "127.0.0.1:17890", "", http.StatusOK},
		{"evil host get", http.MethodGet, "evil.com:17890", "", http.StatusForbidden},
		{"lan same-origin post", http.MethodPost, "192.168.1.50:17890", "http://192.168.1.50:17890", http.StatusOK},
		{"lan wrong-port origin post", http.MethodPost, "192.168.1.50:17890", "http://192.168.1.50:9999", http.StatusForbidden},
		{"lan cross-origin post", http.MethodPost, "192.168.1.50:17890", "https://attacker.example", http.StatusForbidden},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var body *bytes.Reader
			target := "/healthz"
			if tc.method == http.MethodPost {
				target = "/api/git/simulate"
				raw, _ := json.Marshal(map[string]string{"input": "https://github.com/a/b"})
				body = bytes.NewReader(raw)
			} else {
				body = bytes.NewReader(nil)
			}
			req := httptest.NewRequest(tc.method, "http://"+tc.host+target, body)
			req.Host = tc.host
			if tc.origin != "" {
				req.Header.Set("Origin", tc.origin)
			}
			rec := httptest.NewRecorder()
			hLAN.ServeHTTP(rec, req)
			if rec.Code != tc.want {
				t.Fatalf("got %d, want %d: %s", rec.Code, tc.want, rec.Body.String())
			}
		})
	}

	// Wildcard host (0.0.0.0 / ::): allows any Host (e.g. mDNS/Tailscale), still enforces same-origin / loopback Origin on writes.
	for _, wildcard := range []string{"0.0.0.0", "::"} {
		appWild := NewApp(p)
		appWild.ListenHost = wildcard
		hWild := appWild.Handler()

		reqGet := httptest.NewRequest(http.MethodGet, "http://macmini.local:17890/healthz", nil)
		reqGet.Host = "macmini.local:17890"
		recGet := httptest.NewRecorder()
		hWild.ServeHTTP(recGet, reqGet)
		if recGet.Code != http.StatusOK {
			t.Fatalf("wildcard %s GET macmini.local returned %d", wildcard, recGet.Code)
		}

		raw, _ := json.Marshal(map[string]string{"input": "https://github.com/a/b"})
		reqSameOrigin := httptest.NewRequest(http.MethodPost, "http://macmini.local:17890/api/git/simulate", bytes.NewReader(raw))
		reqSameOrigin.Host = "macmini.local:17890"
		reqSameOrigin.Header.Set("Origin", "http://macmini.local:17890")
		recSameOrigin := httptest.NewRecorder()
		hWild.ServeHTTP(recSameOrigin, reqSameOrigin)
		if recSameOrigin.Code != http.StatusOK {
			t.Fatalf("wildcard %s same-origin POST returned %d: %s", wildcard, recSameOrigin.Code, recSameOrigin.Body.String())
		}

		reqEvilOrigin := httptest.NewRequest(http.MethodPost, "http://macmini.local:17890/api/git/simulate", bytes.NewReader(raw))
		reqEvilOrigin.Host = "macmini.local:17890"
		reqEvilOrigin.Header.Set("Origin", "https://attacker.example")
		recEvilOrigin := httptest.NewRecorder()
		hWild.ServeHTTP(recEvilOrigin, reqEvilOrigin)
		if recEvilOrigin.Code != http.StatusForbidden {
			t.Fatalf("wildcard %s cross-origin POST expected 403, got %d", wildcard, recEvilOrigin.Code)
		}
	}
}
