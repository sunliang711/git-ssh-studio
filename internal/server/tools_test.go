package server

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"ops-studio/internal/jobs"
	"ops-studio/internal/localsettings"
	"ops-studio/internal/probe"
	"ops-studio/internal/remote"
	"ops-studio/internal/tools"
)

const demoManifest = `
schema: 1
id: demo
title: Demo
category: test
files: [demo.sh]
entry: demo.sh
probe: {script: probe.sh}
status:
  fields: [{key: value, label: Value, type: size, compare: true, guard: true}]
  tables:
    - {key: rows, label: Rows, id: [name], columns: [{key: name, label: Name, type: text}, {key: on, label: On, type: bool}]}
  rules: [{level: warn, key: value, op: lt, value: 1G, message: small}]
actions:
  - id: set
    title: Set
    risk: change
    conditions: [{left: param.value, op: gt, value: 1M, level: warn, message: odd}]
    params:
      - {name: value, label: Value, type: size, current: value, default: 1G, help: some, none: none, min: 1M, max: 1T}
      - {name: mode, label: Mode, type: select, options: [{value: a, label: A}]}
    steps: [[set, {param: value}]]
    preview: {append: [--dry-run]}
    expect: [{key: value, equals_param: value}]
  - id: reset
    title: Reset
    risk: change
    root: true
    conditions: [{left: status.value, op: gt, value: 1G, message: already small}]
    steps: [[reset]]
  - id: off
    title: Off
    risk: change
    row: rows
    conditions: [{left: row.on, op: equals, value: true, hide: true, message: already off}]
    steps: [[off, {row: name}]]
`

// writeDemoTool creates a tools folder with one tool, which keeps its state next to the script.
func writeDemoTool(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	writeTestFile(t, filepath.Join(dir, "value"), "500M\n", 0o644)
	writeTestFile(t, filepath.Join(dir, "demo.sh"), fmt.Sprintf("#!/bin/sh\necho \"$*\"\ncase $* in *--dry-run) exit ;; esac\necho \"$2\" >'%s/value'\n", dir), 0o644)
	writeTestFile(t, filepath.Join(dir, "manifests/demo/tool.yaml"), demoManifest, 0o644)
	writeTestFile(t, filepath.Join(dir, "manifests/demo/probe.sh"),
		fmt.Sprintf("ok_set value \"$(cat '%s/value')\"\nok_row rows a true\nok_row rows b false\n", dir), 0o644)
	return dir
}

// localSSH makes every SSH host reach this computer.
func localSSH(t *testing.T) {
	t.Helper()
	bin := t.TempDir()
	writeTestFile(t, filepath.Join(bin, "ssh"), "#!/bin/sh\nfor cmd in \"$@\"; do :; done\nexec sh -c \"$cmd\"\n", 0o700)
	writeTestFile(t, filepath.Join(bin, "sudo"), "#!/bin/sh\necho 'sudo: a password is required' >&2\nexit 1\n", 0o700)
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("TMPDIR", t.TempDir())
}

// callToolEndpoints goes through the endpoints for tools in the order a page would.
func callToolEndpoints(t *testing.T, c *contract) {
	dir := writeDemoTool(t)
	before := os.Getenv("PATH")
	localSSH(t)
	c.call("PUT", "/api/settings", fmt.Sprintf(`{"tools_dir": %q, "hidden_hosts": ["other"]}`, dir), new(remoteSettings))
	c.call("GET", "/api/settings", "", new(remoteSettings))
	c.call("GET", "/api/tools", "", new(toolList))
	c.call("POST", "/api/hosts/box/probe", `{}`, new(hostStatus))
	var plan jobs.Plan
	c.call("POST", "/api/plans", `{"host": "box", "tool": "demo", "action": "set", "params": {"value": "2G"}}`, &plan)
	var job jobs.Job
	c.call("POST", "/api/jobs", fmt.Sprintf(`{"plan_id": %q}`, plan.ID), &job)
	for range 200 {
		if c.call("GET", "/api/jobs/"+job.ID, "", &job); !job.State.Active() {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	if job.State != jobs.Succeeded {
		t.Errorf("got %+v", job)
	}
	c.call("GET", "/api/jobs/"+job.ID+"/log?offset=0", "", new(jobs.LogPart))
	c.call("GET", "/api/jobs", "", new(struct {
		Jobs []jobs.Job `json:"jobs"`
	}))
	c.call("DELETE", "/api/jobs/"+job.ID, "", new(struct {
		Status string `json:"status"`
	}))
	t.Setenv("PATH", before)
}

func TestHostOffers(t *testing.T) {
	tool, err := tools.Parse(demoManifest)
	if err != nil {
		t.Fatal(err)
	}
	describe := func(st *probe.Status) string {
		got := newHostStatus(st, &tools.Catalog{Tools: []*tools.Tool{tool}}).Tools["demo"]
		raw, _ := json.Marshal([]any{got.Alerts, got.Actions, got.RowActions})
		return string(raw)
	}
	status := func(change func(*probe.Status)) *probe.Status {
		st := &probe.Status{Elevated: true, Privilege: remote.PrivilegeSudo, Tools: map[string]*probe.Result{"demo": {
			Values: map[string]string{"value": "500M"},
			Tables: map[string]*probe.Table{"rows": {Rows: [][]string{{"a", "true"}, {"b", "false"}}}},
		}}}
		change(st)
		return st
	}
	for name, tc := range map[string]struct {
		change func(*probe.Status)
		want   string
	}{
		"small": {func(*probe.Status) {}, `[[{"level":"warn","message":"small"}],[{"id":"set"},{"id":"reset","reason":"already small"}],{"rows":[[{"id":"off"}],[]]}]`},
		"large": {func(st *probe.Status) { st.Tools["demo"].Values["value"] = "2G" }, `[[],[{"id":"set"},{"id":"reset"}],{"rows":[[{"id":"off"}],[]]}]`},
		"no rights": {func(st *probe.Status) {
			st.Elevated, st.Privilege = false, remote.PrivilegeNone
			st.Tools["demo"].Tables = nil
		}, `[[{"level":"warn","message":"small"}],[{"id":"set"},{"id":"reset","reason":"这个用户没有管理员权限"}],{"rows":[]}]`},
		"missing": {func(st *probe.Status) {
			st.Tools["demo"].Missing, st.Tools["demo"].Tables = []string{"x"}, nil
		}, `[[],[{"id":"set","reason":"缺少命令: x"},{"id":"reset","reason":"缺少命令: x"}],{"rows":[]}]`},
	} {
		if got := describe(status(tc.change)); got != tc.want {
			t.Errorf("%s: got  %s\nwant %s", name, got, tc.want)
		}
	}
}

func TestToolErrorsCarryACode(t *testing.T) {
	app := newTestApp(t)
	dir := writeDemoTool(t)
	localSSH(t)
	h := signedIn(app)
	send := func(method, path, body string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(method, "http://127.0.0.1:17890"+path, strings.NewReader(body)))
		return rec
	}
	if rec := send("GET", "/api/tools", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), "没有找到 init 仓库") {
		t.Errorf("got %d %s", rec.Code, rec.Body)
	}
	if rec := send("PUT", "/api/settings", fmt.Sprintf(`{"tools_dir": %q}`, dir)); rec.Code != 200 {
		t.Fatalf("got %d %s", rec.Code, rec.Body)
	}
	for body, want := range map[string]string{
		`{"host": "box", "tool": "demo", "action": "reset"}`:            `"code":"password_required"`,
		`{"host": "box", "tool": "demo", "action": "off", "row": {}}`:   `"code":"changed"`,
		`{"host": "box", "tool": "nothing", "action": "x"}`:             `没有工具`,
		`{"host": "../x", "tool": "demo", "action": "set"}`:             `"error"`,
		`{"host": "box", "tool": "demo", "action": "set", "params": 1}`: `"error"`,
	} {
		if rec := send("POST", "/api/plans", body); rec.Code < 400 || !strings.Contains(rec.Body.String(), want) {
			t.Errorf("%s: got %d %s", body, rec.Code, rec.Body)
		}
	}
	if rec := send("POST", "/api/jobs", `{"plan_id": "x"}`); rec.Code != 409 {
		t.Errorf("got %d %s", rec.Code, rec.Body)
	}
}

func TestSettingsKeepWhatIsNotNamed(t *testing.T) {
	app := newTestApp(t)
	h := signedIn(app)
	put := func(body string) int {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest("PUT", "http://127.0.0.1:17890/api/settings", strings.NewReader(body)))
		return rec.Code
	}
	if err := localsettings.Update(app.Paths, func(s *localsettings.Settings) { s.GitWorkDir = "~/git" }); err != nil {
		t.Fatal(err)
	}
	for _, body := range []string{`{"tools_dir": "~/tools/"}`, `{"hidden_hosts": ["web", "db", "web"]}`} {
		if got := put(body); got != 200 {
			t.Errorf("%s: %d", body, got)
		}
	}
	for _, body := range []string{`{"tools_dir": "tools"}`, `{"hidden_hosts": ["-oX"]}`, `{"tools_dir": "/a\nb"}`} {
		if got := put(body); got != 400 {
			t.Errorf("%s: %d", body, got)
		}
	}
	// A folder that was written by hand and makes no sense must not keep the pages from opening.
	if err := localsettings.Update(app.Paths, func(s *localsettings.Settings) { s.ToolsDir = "tools" }); err != nil {
		t.Fatal(err)
	}
	if c, err := app.catalog(); err != nil || len(c.Errors) != 1 || c.Tools == nil {
		t.Errorf("got %+v %v", c, err)
	}
	if got := put(`{"tools_dir": "~/tools"}`); got != 200 {
		t.Errorf("the folder cannot be put right: %d", got)
	}
	if err := app.followHiddenHosts([]string{"web"}, "server"); err != nil {
		t.Fatal(err)
	}
	s, err := localsettings.Load(app.Paths)
	if err != nil || s.GitWorkDir != "~/git" || s.ToolsDir != "~/tools" || !slices.Equal(s.HiddenHosts, []string{"db", "server"}) {
		t.Errorf("got %+v %v", s, err)
	}
}
