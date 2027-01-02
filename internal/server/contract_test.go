package server

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"ops-studio/internal/doctor"
	"ops-studio/internal/gitcfg"
	"ops-studio/internal/gitprofile"
	"ops-studio/internal/golden"
	"ops-studio/internal/paths"
	"ops-studio/internal/ros"
	"ops-studio/internal/safefs"
	"ops-studio/internal/sshcfg"
	"ops-studio/internal/tunnel"
)

// fakeSSH stands in for ssh and scp: it describes a host nobody listens on, and accepts every command.
const fakeSSH = `#!/bin/sh
ukhf=""
accept_new=""
for arg in "$@"; do
  if [ "$arg" = -G ]; then
    printf 'hostname 127.0.0.1\nuser demo\nport 1\n'
    exit 0
  fi
  case "$arg" in
    StrictHostKeyChecking=accept-new) accept_new=1 ;;
    UserKnownHostsFile=*) ukhf="${arg#UserKnownHostsFile=}" ;;
  esac
done
if [ -n "$accept_new" ] && [ -n "$ukhf" ]; then
  printf '[127.0.0.1]:1 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAABAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhscHR4f\n' > "$ukhf"
  exit 255
fi
echo code
`

// contract calls endpoints and remembers the type of each response.
type contract struct {
	t     *testing.T
	h     http.Handler
	types map[string]reflect.Type
}

// call sends a request that must succeed, and checks that the response is exactly what res describes.
// The body, when there is one, is decoded into res.
func (c *contract) call(method, path, body string, res any) {
	c.t.Helper()
	req := httptest.NewRequest(method, "http://127.0.0.1:17890"+path, strings.NewReader(body))
	rec := httptest.NewRecorder()
	c.h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		c.t.Fatalf("%s %s: %d %s", method, path, rec.Code, rec.Body.String())
	}
	var value any
	if err := json.Unmarshal(rec.Body.Bytes(), &value); err != nil {
		c.t.Fatalf("%s %s: %v", method, path, err)
	}
	typ := reflect.TypeOf(res).Elem()
	for _, problem := range compareJSON(value, typ, "") {
		c.t.Errorf("%s: %s", req.Pattern, problem)
	}
	if err := json.Unmarshal(rec.Body.Bytes(), res); err != nil {
		c.t.Errorf("%s: %v", req.Pattern, err)
	}
	c.types[req.Pattern] = typ
}

type jsonField struct {
	name     string
	optional bool
	typ      reflect.Type
}

func jsonFields(typ reflect.Type) []jsonField {
	var out []jsonField
	for _, f := range reflect.VisibleFields(typ) {
		tag := f.Tag.Get("json")
		if !f.IsExported() || tag == "-" || (f.Anonymous && tag == "") {
			continue
		}
		name, options, _ := strings.Cut(tag, ",")
		if name == "" {
			name = f.Name
		}
		out = append(out, jsonField{name, strings.Contains(options, "omitempty") || strings.Contains(options, "omitzero"), f.Type})
	}
	slices.SortFunc(out, func(a, b jsonField) int { return strings.Compare(a.name, b.name) })
	return out
}

func isObject(typ reflect.Type) bool {
	return typ.Kind() == reflect.Struct && typ != reflect.TypeFor[time.Time]()
}

func isBytes(typ reflect.Type) bool {
	return typ.Kind() == reflect.Slice && typ.Elem().Kind() == reflect.Uint8
}

// compareJSON lists the fields that the value has but the type lacks, and the other way round.
func compareJSON(value any, typ reflect.Type, at string) []string {
	for typ.Kind() == reflect.Pointer {
		typ = typ.Elem()
	}
	var problems []string
	switch v := value.(type) {
	case []any:
		for _, item := range v {
			if typ.Kind() == reflect.Slice {
				problems = append(problems, compareJSON(item, typ.Elem(), at+"[]")...)
			}
		}
	case map[string]any:
		if !isObject(typ) {
			return nil
		}
		known := make(map[string]bool)
		for _, f := range jsonFields(typ) {
			known[f.name] = true
			if got, ok := v[f.name]; ok {
				problems = append(problems, compareJSON(got, f.typ, at+"."+f.name)...)
			} else if !f.optional {
				problems = append(problems, at+"."+f.name+" is missing")
			}
		}
		for name := range v {
			if !known[name] {
				problems = append(problems, at+"."+name+" is not part of the expected response")
			}
		}
	}
	return problems
}

// describe writes a type the way a client sees it. A trailing ? marks a field that may be absent.
func describe(sb *strings.Builder, label string, typ reflect.Type, depth int) {
	prefix := ""
	for {
		switch {
		case typ.Kind() == reflect.Pointer:
			typ = typ.Elem()
			continue
		case typ.Kind() == reflect.Slice && !isBytes(typ):
			prefix, typ = prefix+"[]", typ.Elem()
			continue
		case typ.Kind() == reflect.Map:
			prefix, typ = prefix+"map of ", typ.Elem()
			continue
		}
		break
	}
	name := ""
	switch {
	case isObject(typ):
		name = "object"
	case typ == reflect.TypeFor[time.Time]():
		name = "time"
	case isBytes(typ):
		name = "base64"
	case typ.Kind() == reflect.String:
		name = "string"
	case typ.Kind() == reflect.Bool:
		name = "bool"
	case typ.Kind() == reflect.Interface:
		name = "any"
	default:
		name = "number"
	}
	fmt.Fprintf(sb, "%s%s: %s%s\n", strings.Repeat("  ", depth), label, prefix, name)
	if !isObject(typ) {
		return
	}
	for _, f := range jsonFields(typ) {
		label := f.name
		if f.optional {
			label += "?"
		}
		describe(sb, label, f.typ, depth+1)
	}
}

// TestAPIContract calls every endpoint once and pins the list of endpoints and the fields they return.
func TestAPIContract(t *testing.T) {
	bin := t.TempDir()
	for _, name := range []string{"ssh", "scp"} {
		writeTestFile(t, filepath.Join(bin, name), fakeSSH, 0o700)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))

	home := t.TempDir()
	writeTestFile(t, filepath.Join(home, ".gitconfig"), "[user]\n\tname = demo\n\temail = demo@example.test\n", 0o600)
	writeTestFile(t, filepath.Join(home, ".ssh", "config"), "Include ~/.ssh/config.local\nInclude ~/.ssh/extra.conf\n", 0o600)
	writeTestFile(t, filepath.Join(home, ".ssh", "extra.conf"), "", 0o600)
	writeTestFile(t, filepath.Join(home, ".ssh", "local"), "Host legacy\n\tHostName 10.0.0.9\n", 0o600)
	writeTestFile(t, filepath.Join(home, ".orbstack", "ssh", "config"), "Host orb\n\tHostName 127.0.0.1\n", 0o600)
	writeTestFile(t, filepath.Join(home, ".ssh", "known_hosts"),
		"old.test ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAABAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhscHR4f\n", 0o600)
	p, err := paths.Discover(home)
	if err != nil {
		t.Fatal(err)
	}
	p.PickDirFunc = func(_ context.Context, startDir, _ string) (string, bool, bool, string) {
		return startDir, false, true, ""
	}
	app := NewApp(p)
	t.Cleanup(func() { app.ROSDrop.Revoke() })
	c := &contract{t: t, h: signedIn(app), types: make(map[string]reflect.Type)}

	c.call("GET", "/api/session", "", new(struct {
		Status string `json:"status"`
	}))

	// SSH hosts. Creating one leaves a backup to restore.
	edit := new(sshcfg.EditResult)
	c.call("POST", "/api/ssh/hosts", `{"aliases":["box"],"options":[{"key":"HostName","value":"10.0.0.5"}]}`, edit)
	c.call("POST", "/api/ssh/hosts/move", `{"from_file":"~/.ssh/config.local","to_file":"~/.ssh/extra.conf","alias":"box","dry_run":true}`, new(sshcfg.EditResult))
	c.call("DELETE", "/api/ssh/hosts", `{"file":"~/.ssh/config.local","alias":"box","dry_run":true}`, new(sshcfg.EditResult))
	c.call("POST", "/api/ssh/enable-orbstack", `{"dry_run":true}`, new(sshcfg.EditResult))
	c.call("POST", "/api/ssh/migrate-legacy-local", `{"dry_run":true}`, new(sshcfg.EditResult))
	c.call("GET", "/api/ssh", "", new(sshcfg.Overview))
	c.call("GET", "/api/ssh/resolve/box", "", new(sshcfg.ResolveResult))
	c.call("POST", "/api/ssh/probe/box", "", new(sshcfg.ProbeResult))
	c.call("POST", "/api/hosts/box/probe", `{}`, new(hostStatus))
	callToolEndpoints(t, app, c)
	c.call("GET", "/api/hosts", "", new(struct {
		Hosts []hostStatus `json:"hosts"`
	}))
	c.call("POST", "/api/ssh/known-hosts/scan", "", new(sshcfg.KnownHostScanResult))
	c.call("POST", "/api/ssh/known-hosts/clean", `{"host":"old.test"}`, new(struct {
		Output string `json:"output"`
	}))
	insp := new(sshcfg.HostKeyInspectResult)
	c.call("POST", "/api/ssh/known-hosts/inspect/box", "", insp)
	c.call("POST", "/api/ssh/known-hosts/trust", fmt.Sprintf(`{"alias":"box","expected_fingerprint":%q}`, insp.Fingerprint), new(sshcfg.TrustKnownHostResult))

	c.call("GET", "/api/backups", "", new(struct {
		Backups []safefs.BackupRecord `json:"backups"`
	}))
	c.call("POST", "/api/backups/"+edit.BackupID+"/restore", `{"dry_run":false}`, new(struct {
		DryRun   bool                `json:"dry_run"`
		HasDiff  bool                `json:"has_diff"`
		Changes  []safefs.FileChange `json:"changes"`
		BackupID string              `json:"backup_id,omitempty"`
	}))

	// Git and its profiles.
	c.call("GET", "/api/git", "", new(gitcfg.Overview))
	c.call("POST", "/api/git/simulate", `{"input":"https://github.com/a/b"}`, new(gitcfg.SimulateResult))
	const profiles = "/api/git/profiles"
	c.call("PUT", "/api/settings", `{"work_dir":"~/sync"}`, new(settingsResponse))
	c.call("GET", profiles+"/import?machine=mac", "", new(gitprofile.ImportPreview))
	c.call("POST", profiles+"/import", `{"machine":"mac","choices":{"user.name":"common","user.email":"machine"}}`, new(gitprofile.State))
	state := new(gitprofile.State)
	c.call("GET", profiles, "", state)
	revision := func() string { return state.Machines[0].Revision }
	save := func(path, format string, args ...any) {
		t.Helper()
		next := new(gitprofile.State)
		c.call("POST", profiles+path, fmt.Sprintf(format, args...), next)
		state = next
	}
	save("/layer", `{"machine":"mac","revision":%q,"content":"[user]\n\temail = a@example.test\n"}`, revision())
	save("/file", `{"machine":"mac","revision":%q,"name":"notes.txt","content":"x\n"}`, revision())
	c.call("POST", profiles+"/settings", fmt.Sprintf(`{"layers":[{"machine":"","revision":%q,"ops":[{"action":"set","section":"pull","key":"rebase","value":"true"}]}]}`, state.Common.Revision), new(gitcfg.EditPreviewResponse))
	c.call("POST", profiles+"/target", `{"machine":"mac","alias":""}`, new(gitprofile.State))
	c.call("GET", profiles+"/export?machine=mac", "", new(gitprofile.Export))
	c.call("POST", profiles+"/apply", `{"machine":"mac","dry_run":true}`, new(gitprofile.ApplyResult))
	c.call("POST", profiles+"/machines", `{"name":"vps"}`, new(gitprofile.State))
	c.call("POST", profiles+"/machines/rename", `{"name":"vps","new_name":"server"}`, new(gitprofile.State))
	c.call("DELETE", profiles+"/machines/server", "", new(gitprofile.State))

	// Tunnels.
	c.call("POST", "/api/tunnels", `{"name":"db","mode":"local","ssh_dest":"box","listen":"127.0.0.1:15432","target":"127.0.0.1:5432"}`, new(tunnel.TunnelInfo))
	c.call("GET", "/api/tunnels", "", new(struct {
		Tunnels []tunnel.TunnelInfo `json:"tunnels"`
	}))
	c.call("GET", "/api/tunnels/db/log", "", new(struct {
		Log string `json:"log"`
	}))
	c.call("POST", "/api/tunnels/db/stop", "", new(struct {
		Stopped string `json:"stopped"`
	}))
	c.call("POST", "/api/tunnels/db/reconnect", "", new(tunnel.TunnelInfo))
	c.call("DELETE", "/api/tunnels/db", "", new(struct {
		Deleted string `json:"deleted"`
	}))

	// RouterOS.
	const setup = `"setup":{"admin_user_password":"secret-pass","pppoe_user":"u","pppoe_password":"p"}`
	const mapping = `"port_mapping":{"subnet":"10.1.0.0/24","bridge":"br-lan","address_list":"pub_ip","mappings":[{"protocol":"tcp","dst_port":"8443","to_addresses":"10.1.0.20","to_ports":"443","comment":"nas"}]}`
	c.call("POST", "/api/ros/port-mapping", `{`+mapping+`}`, new(ros.PortMappingResult))
	c.call("POST", "/api/ros/setup", `{`+setup+`,"include_port_mapping":true,`+mapping+`}`, new(ros.SetupResult))
	c.call("POST", "/api/ros/setup/snippet", `{"setup":{},"options":{"module":"ipv6"}}`, new(ros.SetupSnippetResult))
	c.call("POST", "/api/ros/setup/drop", `{"script":":log info test"}`, new(ros.OneTimeDropStatus))
	c.call("GET", "/api/ros/setup/drop", "", new(ros.OneTimeDropStatus))
	c.call("DELETE", "/api/ros/setup/drop", "", new(ros.OneTimeDropStatus))
	c.call("POST", "/api/ros/setup/push", `{"alias":"router","script":":log info test","validate_only":true}`, new(ros.SSHPushResult))
	c.call("POST", "/api/ros/profiles", `{"name":"home","password":"profile-pass",`+setup+`,`+mapping+`}`, new(ros.ProfileListResult))
	c.call("GET", "/api/ros/profiles", "", new(ros.ProfileListResult))
	c.call("POST", "/api/ros/profiles/unlock", `{"name":"home","password":"profile-pass"}`, new(struct {
		Profile ros.SetupProfile `json:"profile"`
	}))
	c.call("POST", "/api/ros/profiles/rename", `{"name":"home","new_name":"office","password":"profile-pass"}`, new(ros.ProfileListResult))
	c.call("DELETE", "/api/ros/profiles/office", "", new(ros.ProfileListResult))

	// Folders, and the report over everything above.
	c.call("POST", "/api/fs/mkdir", `{"parent_dir":"~/sync","name":"sub"}`, new(paths.DirEntry))
	c.call("GET", "/api/fs/dirs?path=~/sync", "", new(paths.DirBrowseResult))
	c.call("POST", "/api/fs/pick-dir", `{"initial_path":"~/sync"}`, new(paths.PickDirectoryResult))
	c.call("GET", "/api/doctor", "", new(struct {
		Report doctor.Report `json:"report"`
		Paths  paths.Paths   `json:"paths"`
	}))

	var sb strings.Builder
	sb.WriteString("# Endpoints and the fields of their responses. Update with: go test ./internal/server -update\n")
	firstWith := make(map[reflect.Type]string)
	app.apiRoutes(func(pattern string, _ func(http.ResponseWriter, *http.Request)) {
		typ, ok := c.types[pattern]
		if !ok {
			t.Errorf("%s is not covered, add a call for it", pattern)
			return
		}
		if first := firstWith[typ]; first != "" {
			fmt.Fprintf(&sb, "\n%s: same as %s\n", pattern, first)
			return
		}
		firstWith[typ] = pattern
		sb.WriteString("\n")
		describe(&sb, pattern, typ, 0)
	})
	if !t.Failed() {
		golden.Check(t, "api_contract.txt", sb.String())
	}
}

func writeTestFile(t *testing.T, file, content string, mode os.FileMode) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte(content), mode); err != nil {
		t.Fatal(err)
	}
}
