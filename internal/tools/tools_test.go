package tools

import (
	"encoding/json"
	"os/exec"
	"runtime"
	"slices"
	"strings"
	"testing"
	"testing/fstest"
)

// manifest uses every feature of the format, with the limits of the three real tools.
const manifest = `
schema: 1
id: demo
title: Demo
category: tuning
files: [demo.sh, lib/common.sh]
entry: demo.sh
requires:
  commands: [bash]
probe: {script: probe.sh, root: optional, timeout: 10s}
status:
  fields:
    - {key: used, label: Used, type: bytes, compare: true, root: true}
    - {key: max_use, label: Max, type: size, guard: true}
    - {key: keep, label: Keep, type: duration, guard: true}
  tables:
    - key: bans
      label: Bans
      id: [jail, ip]
      root: true
      columns:
        - {key: jail, label: Jail, type: text}
        - {key: ip, label: IP, type: ip}
        - {key: managed, label: Managed, type: bool, guard: true}
        - {key: failures, label: Failures, type: int}
  rules:
    - {level: warn, key: max_use, op: missing, message: no limit}
actions:
  - id: apply
    title: Apply
    risk: danger
    warning: data is lost
    root: true
    timeout: 5m
    conditions:
      - {left: host.container, op: equals, value: false, message: in a container}
      - {left: param.ip, op: not_equals, right: host.ssh_client_ip, message: own address}
      - {left: host.memory_available, op: gt, right: status.used, level: warn, message: low memory}
    params:
      - {name: max_use, label: Max, type: size, current: max_use, default: 500M, required: true, min: 16M, max: 1T}
      - {name: keep, label: Keep, type: duration, current: keep, none: none}
      - {name: ip, label: IP, type: ip, required: true}
      - {name: note, label: Note, type: text}
      - {name: key, label: Key, type: text, secret: true}
      - {name: mode, label: Mode, type: select, options: [{value: fast, label: Fast}, {value: slow, label: Slow}]}
      - {name: dir, label: Dir, type: path}
      - {name: count, label: Count, type: int}
      - {name: force, label: Force, type: bool}
    steps:
      - - apply
        - {param: max_use, flag: --max-use}
        - {param: keep, flag: --keep}
        - {param: ip}
        - {param: note, flag: --note}
        - {param: key, flag: --key}
        - {param: mode, flag: --mode}
        - {param: dir, flag: --dir}
        - {param: count, flag: --count}
        - {param: force, flag: --force}
      - [reload]
    preview: {append: [--dry-run]}
    expect:
      - {key: max_use, equals_param: max_use}
      - {key: keep, equals_param: keep}
      - {table: bans, has: {ip: param.ip, managed: true}}
  - id: unban
    title: Unban
    risk: change
    root: true
    row: bans
    conditions:
      - {left: row.managed, op: equals, value: true, hide: true, message: not managed}
    steps: [[ban, remove, {row: jail}, {row: ip}]]
    expect:
      - {table: bans, lacks: {jail: row.jail, ip: row.ip}}
`

// folder is a tools folder with one manifest.
func folder(text string) fstest.MapFS {
	return fstest.MapFS{
		"demo.sh":                  {Data: []byte("#!/usr/bin/env bash\n")},
		"lib/common.sh":            {Data: []byte("# shared\n")},
		"manifests/demo/tool.yaml": {Data: []byte(text)},
		"manifests/demo/probe.sh":  {Data: []byte("ok_set used 1\n")},
	}
}

func demo(t *testing.T) *Tool {
	t.Helper()
	c, err := Load(folder(manifest))
	if err != nil || len(c.Tools) != 1 {
		t.Fatalf("got %+v %v", c, err)
	}
	return c.Tools[0]
}

func TestLoad(t *testing.T) {
	tool := demo(t)
	if tool.Contents["lib/common.sh"] != "# shared\n" || tool.ProbeScript == "" || !slices.Equal(tool.Interpreter, []string{"bash"}) {
		t.Errorf("files are missing: %+v", tool)
	}
	if tool.Actions[0].Conditions[0].Level != LevelBlock {
		t.Error("conditions must block unless they say otherwise")
	}
}

func TestLoadRejects(t *testing.T) {
	for name, tc := range map[string]struct{ old, new, want string }{
		"unknown field":        {"title: Demo", "title: Demo\ncolor: red", "color"},
		"unknown nested field": {"risk: change", "risk: change\n    colour: red", "colour"},
		"unknown argument key": {"{row: ip}]]", "{row: ip, x: y}]]", "不认识的字段 x"},
		"schema":               {"schema: 1", "schema: 2", "格式版本"},
		"id":                   {"id: demo", "id: ../demo", "编号"},
		"name of a job file":   {"id: demo", "id: log", "编号"},
		"types differ":         {"ip: row.ip}", "ip: row.failures}", "类型不同"},
		"reserved id":          {"id: demo", "id: common", "编号"},
		"wrong type":           {"timeout: 10s", "timeout: soon", "时限"},
		"field type":           {"type: duration, guard: true}", "type: when, guard: true}", "类型"},
		"double field":         {"{key: keep, label: Keep, type: duration, guard: true}", "{key: used, label: Keep, type: duration}", "重复"},
		"double param":         {"name: note,", "name: ip,", "重复"},
		"double action":        {"id: unban", "id: apply", "重复"},
		"risk":                 {"risk: change", "risk: disconnect", "断开 SSH"},
		"danger warning":       {"    warning: data is lost\n", "", "warning"},
		"outside":              {"lib/common.sh]", "../secret]", "读不到文件"},
		"absolute":             {"lib/common.sh]", "/etc/passwd]", "读不到文件"},
		"missing file":         {"lib/common.sh]", "nothing.sh]", "读不到文件"},
		"probe path":           {"script: probe.sh", "script: ../demo/probe.sh", "probe.script"},
		"entry":                {"entry: demo.sh", "entry: other.sh", "entry"},
		"reference":            {"left: host.container", "left: host.nothing", "host.nothing"},
		"row without row":      {"left: host.container", "left: row.managed", "row.managed"},
		"incomparable":         {"right: host.ssh_client_ip", "right: host.cpus", "不能比较"},
		"order of text":        {"{left: param.ip, op: not_equals", "{left: param.ip, op: gt", "不能比较大小"},
		"literal":              {"left: host.container, op: equals, value: false", "left: host.container, op: equals, value: nope", "true 或 false"},
		"operator":             {"op: not_equals", "op: matches", "matches"},
		"flag":                 {"flag: --keep", "flag: 'x y'", "选项"},
		"optional position":    {"{param: note, flag: --note}", "{param: note}", "required"},
		"default":              {"default: 500M", "default: lots", "默认值"},
		"expect column":        {"lacks: {jail: row.jail", "lacks: {jale: row.jail", "jale"},
		"command":              {"commands: [bash]", "commands: ['bash; id']", "命令名"},
		"second document":      {"schema: 1", "---\nschema: 1\n---\nschema: 1", ""},
	} {
		t.Run(name, func(t *testing.T) {
			if !strings.Contains(manifest, tc.old) {
				t.Fatalf("%q is not in the manifest", tc.old)
			}
			_, err := Load(folder(strings.Replace(manifest, tc.old, tc.new, 1)))
			if err == nil || !strings.HasPrefix(err.Error(), "manifests/demo/tool.yaml: ") || !strings.Contains(err.Error(), tc.want) {
				t.Errorf("got %v", err)
			}
		})
	}
}

func TestLoadRejectsTheSameIDTwice(t *testing.T) {
	files := folder(manifest)
	files["manifests/other/tool.yaml"] = files["manifests/demo/tool.yaml"]
	files["manifests/other/probe.sh"] = files["manifests/demo/probe.sh"]
	if _, err := Load(files); err == nil || !strings.Contains(err.Error(), "重复") {
		t.Errorf("got %v", err)
	}
}

func input(extra map[string]string) map[string]string {
	in := map[string]string{"max_use": "1G", "ip": "203.0.113.9"}
	for k, v := range extra {
		in[k] = v
	}
	return in
}

// TestCommandsAreSafe runs the built arguments through a real shell, quoted the way they are sent.
func TestCommandsAreSafe(t *testing.T) {
	a := demo(t).Action("apply")
	for _, evil := range []string{`$(touch x)`, "`id`", `a b`, `'; id; '`, `"$HOME"`, `\`, `*`, `&& id`, `｜管道`, `a;b`} {
		params, err := a.ReadParams(input(map[string]string{"note": evil, "key": evil}))
		if err != nil {
			t.Fatalf("%q: %v", evil, err)
		}
		run, shown, err := a.Commands(params, nil)
		if err != nil {
			t.Fatal(err)
		}
		want := []string{"apply", "--max-use", "1G", "--keep", "none", "203.0.113.9", "--note", evil, "--key", evil}
		if !slices.Equal(run[0], want) || !slices.Equal(run[1], []string{"reload"}) {
			t.Errorf("got %q", run)
		}
		if shown[0][9] != hidden {
			t.Errorf("the secret is visible: %q", shown)
		}
		out, err := exec.Command("sh", append([]string{"-c", `for a; do printf '%s\n' "$a"; done`, "sh"}, run[0]...)...).Output()
		if err != nil || string(out) != strings.Join(want, "\n")+"\n" {
			t.Errorf("%q arrived as %q", evil, out)
		}
	}
	params, err := a.ReadParams(input(map[string]string{"mode": "fast", "dir": "/var/log", "count": "-1", "force": "true", "keep": "14d"}))
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := a.Commands(params, nil); err == nil {
		t.Error("a value that looks like an option must be rejected")
	}
	params["count"] = "3"
	run, _, err := a.Commands(params, nil)
	if want := "apply --max-use 1G --keep 14d 203.0.113.9 --mode fast --dir /var/log --count 3 --force"; err != nil || strings.Join(run[0], " ") != want {
		t.Errorf("got %q %v", run, err)
	}
	unban := demo(t).Action("unban")
	if _, _, err := unban.Commands(nil, map[string]string{"jail": "--all", "ip": "1.2.3.4"}); err == nil {
		t.Error("a cell that looks like an option must be rejected")
	}
	if _, _, err := unban.Commands(nil, map[string]string{"jail": "sshd"}); err == nil {
		t.Error("an empty cell must be rejected")
	}
}

func TestReadParamsRejects(t *testing.T) {
	a := demo(t).Action("apply")
	for name, in := range map[string]map[string]string{
		"missing": {"ip": "203.0.113.9"}, "unknown": input(map[string]string{"other": "1"}),
		"size": input(map[string]string{"max_use": "lots"}), "no unit": input(map[string]string{"max_use": "2048"}),
		"percent": input(map[string]string{"max_use": "10%"}), "too small": input(map[string]string{"max_use": "1M"}),
		"too large": input(map[string]string{"max_use": "2T"}), "overflow": input(map[string]string{"max_use": "99999999999999G"}),
		"ip": input(map[string]string{"ip": "1.2.3"}), "network": input(map[string]string{"ip": "10.0.0.0/8"}),
		"zone": input(map[string]string{"ip": "fe80::1%eth0"}), "line break": input(map[string]string{"note": "a\nb"}),
		"zero byte": input(map[string]string{"note": "a\x00b"}), "duration": input(map[string]string{"keep": "later"}),
		"zero duration": input(map[string]string{"keep": "0d"}), "bare duration": input(map[string]string{"keep": "14"}), "choice": input(map[string]string{"mode": "other"}),
		"relative": input(map[string]string{"dir": "var"}), "dots": input(map[string]string{"dir": "/var/../etc"}),
		"int": input(map[string]string{"count": "1.5"}), "bool": input(map[string]string{"force": "yes"}),
	} {
		if _, err := a.ReadParams(in); err == nil {
			t.Errorf("%s must be rejected", name)
		}
	}
}

func TestValuesCompareByMeaning(t *testing.T) {
	for _, tc := range []struct {
		typ  Type
		a, b string
		same bool
	}{
		{Size, "1024M", "1G", true}, {Size, "500m", "500M", true}, {Size, "1G", "1000M", false},
		{Duration, "1month", "1M", true}, {Duration, "14d", "2w", true}, {Duration, "1d 12h", "36h", true},
		{Duration, "1m", "1month", false}, {IP, "::ffff:1.2.3.4", "1.2.3.4", true}, {IP, "2001:db8::1", "2001:0DB8:0::1", true},
		{Text, "A", "a", false}, {Bool, "true", "true", true},
	} {
		x, err1 := parse(tc.typ, tc.a)
		y, err2 := parse(tc.typ, tc.b)
		if err1 != nil || err2 != nil || x.equal(y) != tc.same {
			t.Errorf("%s %q %q: %v %v", tc.typ, tc.a, tc.b, err1, err2)
		}
	}
}

func goodState() State {
	return State{
		Host:   map[string]string{"container": "false", "ssh_client_ip": "203.0.113.7", "memory_available": "1000"},
		Values: map[string]string{"used": "10", "max_use": "500M"},
		Tables: map[string][][]string{"bans": {{"sshd", "203.0.113.9", "true", "3"}, {"web", "203.0.113.9", "false", "1"}}},
		Read:   true, Elevated: true,
	}
}

func messages(issues []Issue) string {
	var out []string
	for _, i := range issues {
		out = append(out, i.Level+":"+i.Message)
	}
	return strings.Join(out, ",")
}

func TestConditions(t *testing.T) {
	tool := demo(t)
	apply := tool.Action("apply")
	for name, tc := range map[string]struct {
		change func(*Env)
		want   string
	}{
		"all hold":          {func(*Env) {}, ""},
		"container":         {func(e *Env) { e.Host["container"] = "true" }, "block:in a container"},
		"container unknown": {func(e *Env) { delete(e.Host, "container") }, "block:in a container"},
		"own address":       {func(e *Env) { e.Params["ip"] = "::ffff:203.0.113.7" }, "block:own address"},
		"address unknown":   {func(e *Env) { delete(e.Host, "ssh_client_ip") }, "block:own address"},
		"memory":            {func(e *Env) { e.Values["used"] = "5000" }, "warn:low memory"},
		"not root":          {func(e *Env) { e.Elevated = false; delete(e.Values, "used") }, "warn:low memory"},
		"no parameters":     {func(e *Env) { e.Params = nil; e.Host["ssh_client_ip"] = "" }, ""},
	} {
		env := Env{State: goodState(), Params: map[string]string{"ip": "203.0.113.9"}}
		tc.change(&env)
		if got := messages(tool.Check(apply, env)); got != tc.want {
			t.Errorf("%s: got %q, want %q", name, got, tc.want)
		}
	}
	unban, table := tool.Action("unban"), tool.Table("bans")
	state := goodState()
	for _, row := range state.Tables["bans"] {
		values := table.RowValues(row)
		if offered, _ := tool.Offer(unban, Env{State: state, Row: values}); offered != (values["jail"] == "sshd") {
			t.Errorf("%v: offered %v", values, offered)
		}
	}
	state.Host["container"] = "true"
	if offered, reason := tool.Offer(apply, Env{State: state}); !offered || reason != "in a container" {
		t.Errorf("got %v %q", offered, reason)
	}
}

func TestAlerts(t *testing.T) {
	tool, s := demo(t), goodState()
	if got := tool.Alerts(s); len(got) != 0 {
		t.Errorf("got %v", got)
	}
	delete(s.Values, "max_use")
	if got := messages(tool.Alerts(s)); got != "warn:no limit" {
		t.Errorf("got %q", got)
	}
	s.Read = false
	if got := tool.Alerts(s); len(got) != 0 {
		t.Errorf("nothing is known, yet got %v", got)
	}
}

func TestVerify(t *testing.T) {
	tool := demo(t)
	apply, unban := tool.Action("apply"), tool.Action("unban")
	env := Env{Params: map[string]string{"max_use": "1G", "keep": "", "ip": "203.0.113.9"}}
	passed := func(results []Result) (out []bool) {
		for _, r := range results {
			out = append(out, r.Passed)
		}
		return out
	}
	after := goodState()
	after.Values["max_use"] = "1024M"
	if got := passed(tool.Verify(apply, env, after)); !slices.Equal(got, []bool{true, true, true}) {
		t.Errorf("got %v", got)
	}
	after.Values["keep"] = "1month"
	after.Tables["bans"] = after.Tables["bans"][1:]
	if got := passed(tool.Verify(apply, env, after)); !slices.Equal(got, []bool{true, false, false}) {
		t.Errorf("an empty parameter means unset, and every cell counts: %v", got)
	}
	if got := passed(tool.Verify(apply, env, State{})); !slices.Equal(got, []bool{false, false, false}) {
		t.Errorf("nothing can be confirmed without a state: %v", got)
	}

	row := tool.Table("bans").RowValues([]string{"sshd", "203.0.113.9", "true", "3"})
	for name, tc := range map[string]struct {
		change func(*State)
		want   bool
	}{
		"still there": {func(*State) {}, false},
		"gone":        {func(s *State) { s.Tables["bans"] = s.Tables["bans"][1:] }, true},
		"cut off":     {func(s *State) { s.Tables = nil; s.Truncated = map[string]bool{"bans": true} }, false},
		"not root":    {func(s *State) { s.Tables = nil; s.Elevated = false }, false},
	} {
		after := goodState()
		tc.change(&after)
		if got := passed(tool.Verify(unban, Env{Row: row}, after)); !slices.Equal(got, []bool{tc.want}) {
			t.Errorf("%s: got %v", name, got)
		}
	}
	// Not finding something unknown proves nothing.
	if got := passed(tool.Verify(unban, Env{Row: map[string]string{"jail": "sshd"}}, goodState())); !slices.Equal(got, []bool{false}) {
		t.Errorf("without an address: got %v", got)
	}
}

func TestGuardsAndRows(t *testing.T) {
	tool, s := demo(t), goodState()
	table := tool.Table("bans")
	row := table.FindRow(s.Tables["bans"], map[string]string{"jail": "web", "ip": "203.0.113.9"})
	if row["managed"] != "false" || table.FindRow(s.Tables["bans"], map[string]string{"jail": "web"}) != nil {
		t.Errorf("got %v", row)
	}
	got := tool.Guards(tool.Action("unban"), Env{State: s, Row: row})
	if len(got) != 3 || got["status.max_use"] != "500M" || got["status.keep"] != "" || got["row.managed"] != "false" {
		t.Errorf("got %v", got)
	}
}

func TestBuiltin(t *testing.T) {
	var ids []string
	for _, tool := range Builtin().Tools {
		ids = append(ids, tool.ID)
	}
	if want := []string{"apt-source", "docker", "fail2ban", "journald-limit", "sudo", "swap"}; !slices.Equal(ids, want) {
		t.Errorf("got %v, want %v", ids, want)
	}
	sudoTool := Builtin().Tool("sudo")
	grant := sudoTool.Action("grant")
	if grant == nil || len(grant.Params) != 1 || grant.Params[0].Name != "username" || grant.Params[0].Current != "current_user" {
		t.Fatalf("unexpected sudo grant action: %+v", grant)
	}
	env := Env{
		State: State{
			Read:   true,
			Values: map[string]string{"installed": "true", "visudo": "true", "current_user": "alice"},
		},
		Params: map[string]string{"username": "root"},
	}
	if issues := sudoTool.Check(grant, env); len(issues) == 0 {
		t.Fatal("expected root username to be blocked by condition")
	}
	env.Params["username"] = "deploy"
	if issues := sudoTool.Check(grant, env); len(issues) != 0 {
		t.Fatalf("expected custom non-root username to pass conditions, got %+v", issues)
	}
}

// TestLinuxSwapScript runs the script against a simulated kernel.
func TestLinuxSwapScript(t *testing.T) {
	python, err := exec.LookPath("python3")
	if runtime.GOOS != "linux" || err != nil {
		t.Skip("needs Linux and Python")
	}
	if out, err := exec.Command(python, "testdata/linux_swap_test.py").CombinedOutput(); err != nil {
		t.Errorf("%v\n%s", err, out)
	}
}

func TestListsAreNeverNull(t *testing.T) {
	tool, err := Parse("schema: 1\nid: a\ntitle: A\ncategory: c\nfiles: [a.sh]\nentry: a.sh\nprobe: {script: probe.sh}\n" +
		"actions: [{id: x, title: X, risk: read, steps: [[x]]}]\n")
	if err != nil {
		t.Fatal(err)
	}
	if raw, err := json.Marshal(tool); err != nil || strings.Contains(string(raw), "null") {
		t.Errorf("got %s %v", raw, err)
	}
}
