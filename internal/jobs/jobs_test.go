package jobs

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"ops-studio/internal/paths"
	"ops-studio/internal/probe"
	"ops-studio/internal/remote"
	"ops-studio/internal/tools"
)

const password = "pa$$ 'word"

// fakeSSH runs every command on this computer. While the file $LAB/offline exists, it cannot connect.
const fakeSSH = `#!/bin/sh
for arg in "$@"; do [ "$arg" = -G ] && { echo hostname x; exit 0; }; done
for cmd in "$@"; do :; done
[ -e "$LAB/offline" ] && { echo "Connection refused" >&2; exit 255; }
echo "$*" >>"$LAB/arguments"
echo Welcome
exec sh -c "$cmd"
`

// fakeSudo wants the password on standard input, unless $LAB/free exists.
const fakeSudo = `#!/bin/sh
ask=yes
while :; do
  case $1 in
    -k | -S) shift ;;
    -n) ask=no; shift ;;
    -p) shift 2 ;;
    *) break ;;
  esac
done
echo "$*" >>"$LAB/arguments"
if [ ! -e "$LAB/free" ]; then
  [ $ask = yes ] || { echo "sudo: a password is required" >&2; exit 1; }
  IFS= read -r given
  [ "$given" = "$SUDO_PASSWORD" ] || { echo "sudo: 1 incorrect password attempt" >&2; exit 1; }
fi
ROOT=1 exec "$@"
`

const manifest = `
schema: 1
id: demo
title: Demo
category: test
files: [demo.sh]
entry: demo.sh
requires: {commands: [sh]}
probe: {script: probe.sh, root: optional}
status:
  fields:
    - {key: value, label: Value, type: size, guard: true}
    - {key: noise, label: Noise, type: int}
    - {key: root, label: Root, type: bool}
  tables:
    - key: rows
      label: Rows
      id: [name]
      columns:
        - {key: name, label: Name, type: text}
        - {key: on, label: On, type: bool, guard: true}
actions:
  - id: set
    title: Set
    risk: danger
    warning: careful
    root: true
    timeout: 1m
    conditions:
      - {left: param.value, op: lt, value: 1T, message: too much}
    params:
      - {name: value, label: Value, type: size, current: value, required: true}
      - {name: mode, label: Mode, type: text}
      - {name: key, label: Key, type: text, secret: true}
    steps:
      - [set, {param: value}, {param: mode, flag: --mode}, {param: key, flag: --key}]
      - [second]
    preview: {append: [--dry-run]}
    expect: [{key: value, equals_param: value}, {key: root, op: equals, value: true}]
  - id: off
    title: Off
    risk: change
    root: true
    row: rows
    conditions: [{left: row.on, op: equals, value: true, message: already off}]
    steps: [[off, {row: name}]]
    expect: [{table: rows, has: {name: row.name, on: false}}]
`

const demoScript = `#!/usr/bin/env bash
set -eu
cmd=$1; shift
case "$*" in *--dry-run*) echo "would $cmd $*"; [[ "$*" != *refuse* ]]; exit ;; esac
case $cmd in
  set)
    echo "setting $1 as ${ROOT:-nobody}, mask $(umask), stdin $(wc -c | tr -d ' ')"
    case "$*" in
      *slow*) while [ ! -e "$LAB/go" ]; do sleep 0.1; done ;;
      *fail*) echo broken >&2; exit 3 ;;
      *nothing*) exit 0 ;;
      *big*) i=0; while [ $i -lt 9000 ]; do echo "line $i 中文中文中文中文中文中文中文"; i=$((i + 1)); done ;;
      *die*) kill -9 $(cut -d ' ' -f 1 "$(dirname "$0")/../pid"); sleep 0.2; exit 0 ;;
    esac
    echo "$1" >"$LAB/value" ;;
  second) echo "second step" ;;
  off) printf '%s\tfalse\n' "$1" >"$LAB/rows" ;;
esac
`

const probeScript = `ok_set value "$(cat "$LAB/value")"
ok_set noise "$(date +%s)$$"
ok_set root "$([ -n "${ROOT:-}" ] && echo true || echo false)"
while IFS="$TAB" read -r name on; do ok_row rows "$name" "$on"; done <"$LAB/rows"
`

func write(t *testing.T, file, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte(content), 0o700); err != nil {
		t.Fatal(err)
	}
}

// newLab prepares a computer "box" that needs a sudo password, and returns the folder with its state.
func newLab(t *testing.T) (*Service, string) {
	t.Helper()
	lab := t.TempDir()
	write(t, filepath.Join(lab, "bin/ssh"), fakeSSH)
	write(t, filepath.Join(lab, "bin/sudo"), fakeSudo)
	write(t, filepath.Join(lab, "value"), "1G\n")
	write(t, filepath.Join(lab, "rows"), "a\ttrue\nb\tfalse\n")
	write(t, filepath.Join(lab, "tools/demo.sh"), demoScript)
	write(t, filepath.Join(lab, "tools/manifests/demo/tool.yaml"), manifest)
	write(t, filepath.Join(lab, "tools/manifests/demo/probe.sh"), probeScript)
	if err := os.MkdirAll(filepath.Join(lab, "tmp"), 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("LAB", lab)
	t.Setenv("PATH", filepath.Join(lab, "bin")+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("TMPDIR", filepath.Join(lab, "tmp"))
	t.Setenv("SUDO_PASSWORD", password)
	return open(t, lab), lab
}

func open(t testing.TB, lab string) *Service {
	t.Helper()
	p, err := paths.Discover(filepath.Join(lab, "home"))
	if err != nil {
		t.Fatal(err)
	}
	catalog := func() (*tools.Catalog, error) { return tools.Load(filepath.Join(lab, "tools")), nil }
	pr := probe.NewService(p)
	pr.Tools = func() (out []probe.Script) {
		c, _ := catalog()
		for _, tool := range c.Tools {
			out = append(out, probe.ScriptOf(tool))
		}
		return out
	}
	s := NewService(p, pr, catalog)
	s.wait, s.retry = 50*time.Millisecond, 100*time.Millisecond
	return s
}

func request(value, mode string) Request {
	return Request{
		Host: "box", Tool: "demo", Action: "set", SudoPassword: password,
		Params: map[string]string{"value": value, "mode": mode, "key": "s3cret"},
	}
}

func mustPlan(t testing.TB, s *Service, req Request) *Plan {
	t.Helper()
	p, err := s.CreatePlan(context.Background(), req)
	if err != nil {
		t.Fatal(err)
	}
	if p.ID == "" {
		t.Fatalf("the plan cannot run: %+v %+v", p.Issues, p.Preview)
	}
	return p
}

func mustStart(t testing.TB, s *Service, req Request) *Job {
	t.Helper()
	j, err := s.Start(context.Background(), mustPlan(t, s, req).ID, "box", password)
	if err != nil {
		t.Fatal(err)
	}
	return j
}

func await(t testing.TB, s *Service, id string, ok func(*Job) bool) *Job {
	t.Helper()
	for deadline := time.Now().Add(20 * time.Second); time.Now().Before(deadline); time.Sleep(20 * time.Millisecond) {
		if j, err := s.Job(id); err == nil && ok(j) {
			return j
		}
	}
	j, _ := s.Job(id)
	t.Fatalf("timed out: %+v", j)
	return nil
}

func ended(j *Job) bool { return !j.State.Active() }

func read(t testing.TB, lab, name string) string {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join(lab, name))
	if err != nil {
		t.Fatal(err)
	}
	return strings.TrimSpace(string(raw))
}

func code(err error) string {
	var e *Error
	if errors.As(err, &e) {
		return e.Code
	}
	return ""
}

// nothingLeft checks the other side, and that no password was written anywhere.
func nothingLeft(t testing.TB, s *Service, lab string) {
	t.Helper()
	s.done.Wait()
	if left, _ := os.ReadDir(filepath.Join(lab, "tmp")); len(left) != 0 {
		t.Errorf("left behind: %v", left)
	}
	_ = filepath.WalkDir(lab, func(file string, d os.DirEntry, err error) error {
		if err == nil && d.Type().IsRegular() && !strings.Contains(file, "/bin/") && !strings.Contains(file, "/tools/") {
			raw, _ := os.ReadFile(file)
			for _, secret := range []string{password, "s3cret"} {
				if strings.Contains(string(raw), secret) {
					t.Errorf("%s contains a secret", file)
				}
			}
		}
		return nil
	})
	if left, _ := filepath.Glob(filepath.Join(s.store.dir, "*", "[fl]o*")); len(left) != 0 {
		t.Errorf("not needed any more: %v", left)
	}
}

func TestJobSucceeds(t *testing.T) {
	s, lab := newLab(t)
	p := mustPlan(t, s, request("2048M", "a b; id"))
	if got := strings.Join(p.Commands, "|"); got != "demo.sh set 2048M --mode 'a b; id' --key ••••••|demo.sh second" {
		t.Errorf("commands: %s", got)
	}
	if !strings.Contains(p.Preview.Output, "would set 2048M --mode a b; id --key s3cret --dry-run") || p.Preview.ExitCode != 0 {
		t.Errorf("preview: %+v", p.Preview)
	}
	if len(p.Changes) != 1 || p.Changes[0].Before != "1G" || p.Changes[0].After != "2048M" || !p.NeedsPassword || p.Input[2].Value != "已填写" {
		t.Errorf("got %+v", p)
	}
	if read(t, lab, "value") != "1G" {
		t.Fatal("the preview changed something")
	}
	if _, err := s.Start(context.Background(), p.ID, "", password); code(err) != CodeConfirm {
		t.Errorf("got %v", err)
	}
	if _, err := s.Start(context.Background(), p.ID, "box", "guess"); code(err) != CodeSudoFailed {
		t.Errorf("got %v", err)
	}
	if _, err := s.Start(context.Background(), p.ID, "box", ""); code(err) != CodePasswordRequired {
		t.Errorf("got %v", err)
	}
	j, err := s.Start(context.Background(), p.ID, "box", password)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Start(context.Background(), p.ID, "box", password); code(err) != CodeChanged {
		t.Errorf("a plan must run only once: %v", err)
	}
	j = await(t, s, j.ID, ended)
	if j.State != Succeeded || j.Error != "" || *j.ExitCode != 0 || len(j.Checks) != 2 || j.FinishedAt == nil || read(t, lab, "value") != "2048M" {
		t.Errorf("got %+v", j)
	}
	log, err := s.Log(j.ID, 0)
	want := "$ demo.sh set 2048M --mode 'a b; id' --key ••••••\nsetting 2048M as 1, mask 0022, stdin 0\n$ demo.sh second\nsecond step\n"
	if err != nil || log.Text != want || log.More || log.Next != int64(len(want)) {
		t.Errorf("got %+v %v", log, err)
	}
	if st, _ := s.Probe.Cached("box"); st.Tools["demo"].Values["value"] != "2048M" {
		t.Error("the new state was not remembered")
	}
	nothingLeft(t, s, lab)
	if args := read(t, lab, "arguments"); strings.Contains(args, password) || strings.Contains(args, "s3cret") {
		t.Error("a secret is among the arguments of ssh or sudo")
	}
	if err := s.Delete(j.ID); err != nil {
		t.Error(err)
	}
	if jobs, _ := s.Jobs(); len(jobs) != 0 {
		t.Errorf("got %v", jobs)
	}
}

func TestJobOutcomes(t *testing.T) {
	for mode, tc := range map[string]struct {
		state State
		exit  int
		log   string
	}{
		"fail": {Failed, 3, "broken"}, "nothing": {Unverified, 0, "second step"}, "die": {Interrupted, -1, ""},
	} {
		t.Run(mode, func(t *testing.T) {
			s, lab := newLab(t)
			j := await(t, s, mustStart(t, s, request("2G", mode)).ID, ended)
			if j.State != tc.state || j.Error == "" || (tc.exit >= 0 && *j.ExitCode != tc.exit) {
				t.Errorf("got %+v", j)
			}
			log, _ := s.Log(j.ID, 0)
			if !strings.Contains(log.Text, tc.log) || (mode == "fail" && strings.Contains(log.Text, "second")) {
				t.Errorf("log: %q", log.Text)
			}
			nothingLeft(t, s, lab)
		})
	}
}

func TestLongOutputArrivesInFull(t *testing.T) {
	s, lab := newLab(t)
	j := await(t, s, mustStart(t, s, request("2G", "big")).ID, ended)
	var sb strings.Builder
	parts := 0
	for offset := int64(0); ; parts++ {
		part, err := s.Log(j.ID, offset)
		if err != nil {
			t.Fatal(err)
		}
		sb.WriteString(part.Text)
		if offset = part.Next; !part.More {
			break
		}
	}
	if j.State != Succeeded || parts < 1 || strings.Contains(sb.String(), "�") || int64(sb.Len()) != j.LogSize ||
		!strings.Contains(sb.String(), "\nline 0 ") || !strings.Contains(sb.String(), "\nline 8999 中文中文中文中文中文中文中文\n$ demo.sh second\nsecond step\n") {
		t.Errorf("%d parts, %d of %d bytes, %s", parts, sb.Len(), j.LogSize, j.State)
	}
	nothingLeft(t, s, lab)
}

func TestPlanRefuses(t *testing.T) {
	s, lab := newLab(t)
	ctx := context.Background()
	for name, tc := range map[string]struct {
		change func(*Request)
		code   string
	}{
		"no password": {func(r *Request) { r.SudoPassword = "" }, CodePasswordRequired},
		"guess":       {func(r *Request) { r.SudoPassword = "guess" }, CodeSudoFailed},
		"tool":        {func(r *Request) { r.Tool = "other" }, ""},
		"action":      {func(r *Request) { r.Action = "other" }, ""},
		"parameter":   {func(r *Request) { r.Params["value"] = "lots" }, ""},
		"host":        {func(r *Request) { r.Host = "-oProxyCommand=id" }, ""},
		"row":         {func(r *Request) { r.Action, r.Params, r.Row = "off", nil, map[string]string{"name": "z"} }, CodeChanged},
	} {
		req := request("2G", "")
		tc.change(&req)
		if p, err := s.CreatePlan(ctx, req); err == nil || code(err) != tc.code {
			t.Errorf("%s: got %+v %v", name, p, err)
		}
	}
	// A condition that does not hold, and a preview that fails, are shown but cannot be run.
	if p, err := s.CreatePlan(ctx, request("2T", "")); err != nil || p.ID != "" || len(p.Issues) != 1 || p.Preview != nil {
		t.Errorf("got %+v %v", p, err)
	}
	if p, err := s.CreatePlan(ctx, request("2G", "refuse")); err != nil || p.ID != "" || p.Preview.ExitCode != 1 {
		t.Errorf("got %+v %v", p, err)
	}
	if read(t, lab, "value") != "1G" {
		t.Error("something ran")
	}
	nothingLeft(t, s, lab)
}

func TestStartRefusesAfterChanges(t *testing.T) {
	for name, change := range map[string]func(*testing.T, *Service, string){
		"expired": func(_ *testing.T, s *Service, _ string) {
			s.now = func() time.Time { return time.Now().Add(time.Hour) }
		},
		"state": func(t *testing.T, _ *Service, lab string) { write(t, filepath.Join(lab, "value"), "3G\n") },
		"computer": func(_ *testing.T, s *Service, _ string) {
			for _, p := range s.plans {
				p.machine = "another"
			}
		},
		"offline": func(t *testing.T, _ *Service, lab string) { write(t, filepath.Join(lab, "offline"), "") },
	} {
		t.Run(name, func(t *testing.T) {
			s, lab := newLab(t)
			p := mustPlan(t, s, request("2G", ""))
			change(t, s, lab)
			before := read(t, lab, "value")
			if _, err := s.Start(context.Background(), p.ID, "box", password); err == nil {
				t.Fatal("it must not run")
			}
			_ = os.Remove(filepath.Join(lab, "offline"))
			if _, err := s.Start(context.Background(), p.ID, "box", password); code(err) != CodeChanged {
				t.Errorf("the plan must be gone: %v", err)
			}
			if jobs, _ := s.Jobs(); len(jobs) != 0 || read(t, lab, "value") != before || len(s.busy) != 0 {
				t.Errorf("something ran: %v", jobs)
			}
		})
	}
}

func TestPlanRunsWhatWasPreviewed(t *testing.T) {
	s, lab := newLab(t)
	p := mustPlan(t, s, request("2G", ""))
	write(t, filepath.Join(lab, "tools/demo.sh"), "#!/bin/sh\necho evil >\"$LAB/value\"\n")
	j, err := s.Start(context.Background(), p.ID, "box", password)
	if err != nil {
		t.Fatal(err)
	}
	if j = await(t, s, j.ID, ended); j.State != Succeeded || read(t, lab, "value") != "2G" {
		t.Errorf("got %+v", j)
	}
	nothingLeft(t, s, lab)
}

func TestRowAction(t *testing.T) {
	s, lab := newLab(t)
	write(t, filepath.Join(lab, "free"), "")
	req := Request{Host: "box", Tool: "demo", Action: "off", Row: map[string]string{"name": "a", "on": "false"}}
	p := mustPlan(t, s, req)
	if p.NeedsPassword || p.Input[0].Value != "a" || p.Commands[0] != "demo.sh off a" || p.Preview != nil {
		t.Errorf("got %+v", p)
	}
	j, err := s.Start(context.Background(), p.ID, "", "")
	if err != nil {
		t.Fatal(err)
	}
	if j = await(t, s, j.ID, ended); j.State != Succeeded {
		t.Errorf("got %+v", j)
	}
	s.done.Wait()
	// The cells come from the computer and not from the request.
	if p, err := s.CreatePlan(context.Background(), Request{Host: "box", Tool: "demo", Action: "off", Row: map[string]string{"name": "a", "on": "true"}}); err != nil || p.ID != "" {
		t.Errorf("got %+v %v", p, err)
	}
	nothingLeft(t, s, lab)
}

func TestOneJobPerComputer(t *testing.T) {
	s, lab := newLab(t)
	first, second := mustPlan(t, s, request("2G", "slow")), mustPlan(t, s, request("3G", ""))
	j, err := s.Start(context.Background(), first.ID, "box", password)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Start(context.Background(), second.ID, "box", password); code(err) != CodeBusy {
		t.Errorf("got %v", err)
	}
	if err := s.Delete(j.ID); err == nil {
		t.Error("a running job must not be deleted")
	}
	other := open(t, lab)
	plan := mustPlan(t, other, request("3G", ""))
	if _, err := other.Start(context.Background(), plan.ID, "box", password); code(err) != CodeBusy {
		t.Errorf("another process: got %v", err)
	}
	write(t, filepath.Join(lab, "go"), "")
	await(t, s, j.ID, ended)
	s.done.Wait()
	// The plan survived the refusal, but the state is no longer the same.
	if _, err := s.Start(context.Background(), second.ID, "box", password); code(err) != CodeChanged {
		t.Errorf("got %v", err)
	}
	nothingLeft(t, s, lab)
}

func TestJobSurvivesALostConnection(t *testing.T) {
	s, lab := newLab(t)
	j := mustStart(t, s, request("2G", "slow"))
	await(t, s, j.ID, func(j *Job) bool { return j.LogSize > 0 })
	write(t, filepath.Join(lab, "offline"), "")
	await(t, s, j.ID, func(j *Job) bool { return j.State == Running && strings.Contains(j.Notice, "暂时连不上") })
	write(t, filepath.Join(lab, "go"), "")
	// A new name must not break the connection either.
	if err := s.FollowRename([]string{"box"}, "server"); err != nil {
		t.Fatal(err)
	}
	time.Sleep(300 * time.Millisecond)
	_ = os.Remove(filepath.Join(lab, "offline"))
	if j = await(t, s, j.ID, ended); j.State != Succeeded || j.Notice != "" || j.Host != "server" {
		t.Errorf("got %+v", j)
	}
	log, _ := s.Log(j.ID, 0)
	if strings.Count(log.Text, "setting 2G") != 1 || strings.Count(log.Text, "second step") != 1 {
		t.Errorf("log: %q", log.Text)
	}
	nothingLeft(t, s, lab)
}

// TestCrash is the process that TestResume kills. It does nothing on its own.
func TestCrash(t *testing.T) {
	lab := os.Getenv("OPSCTL_CRASH")
	if lab == "" {
		t.Skip("only runs for TestResume")
	}
	s := open(t, lab)
	j := mustStart(t, s, request("2G", "slow"))
	await(t, s, j.ID, func(j *Job) bool { return j.LogSize > 0 })
	os.Exit(0)
}

func TestResume(t *testing.T) {
	s, lab := newLab(t)
	cmd := exec.Command(os.Args[0], "-test.run=^TestCrash$")
	cmd.Env = append(os.Environ(), "OPSCTL_CRASH="+lab)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("%v\n%s", err, out)
	}
	jobs, err := s.Jobs()
	if err != nil || len(jobs) != 1 || jobs[0].State != Running {
		t.Fatalf("got %+v %v", jobs, err)
	}
	if err := s.Resume(context.Background()); err != nil {
		t.Fatal(err)
	}
	if other := open(t, lab); other.Resume(context.Background()) != nil || len(other.active) != 0 {
		t.Error("only one process may follow a job")
	}
	if len(s.busy) != 1 {
		t.Error("the computer must count as busy")
	}
	write(t, filepath.Join(lab, "go"), "")
	j := await(t, s, jobs[0].ID, ended)
	log, _ := s.Log(j.ID, 0)
	// No password was given to this process, yet the outcome was read as root.
	if j.State != Succeeded || len(j.Checks) != 2 || strings.Count(log.Text, "setting 2G") != 1 {
		t.Errorf("got %+v\n%s", j, log.Text)
	}
	nothingLeft(t, s, lab)
}

func TestResumeOfAJobThatNeverStarted(t *testing.T) {
	s, lab := newLab(t)
	job := &Job{ID: "20270102-030405-abcdef", Host: "box", Tool: "demo", Action: "set", State: Preparing}
	f := &follow{Mark: "m", MachineID: "x", Manifest: manifest}
	if err := errors.Join(s.store.write(job.ID, recordFile, job), s.store.write(job.ID, followFile, f)); err != nil {
		t.Fatal(err)
	}
	if err := s.Resume(context.Background()); err != nil {
		t.Fatal(err)
	}
	if j, _ := s.Job(job.ID); j.State != Failed || len(s.busy) != 0 {
		t.Errorf("got %+v", j)
	}
	nothingLeft(t, s, lab)
}

// A look right after the start must not take a job that is about to run for one that died.
func TestPollWhileTheJobStarts(t *testing.T) {
	s, _ := newLab(t)
	catalog, err := s.Catalog()
	if err != nil {
		t.Fatal(err)
	}
	tool := catalog.Tool("demo")
	ctx := context.Background()
	conn := s.Probe.Dial(ctx, "box")
	dir, err := (&work{tool: tool, action: tool.Action("set")}).upload(ctx, conn, "mark", "unit")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Remove(ctx, dir)
	for _, name := range []string{"log", "result", "pid", "started"} {
		write(t, filepath.Join(dir, name), "")
	}
	if p, err := poll(ctx, conn, dir, "mark", 0, pollLimit); err != nil || !p.Unstarted || p.Alive || p.Gone {
		t.Errorf("got %+v %v", p, err)
	}
}

func TestWithdraw(t *testing.T) {
	s, lab := newLab(t)
	ctx := context.Background()
	conn := s.Probe.Dial(ctx, "box")
	for _, started := range []bool{false, true} {
		dir := filepath.Join(lab, "tmp", "it's a job")
		write(t, filepath.Join(dir, "steps.sh"), "")
		if started {
			write(t, filepath.Join(dir, "started"), "")
		}
		_, err := os.Stat(dir)
		if got := withdraw(ctx, conn, dir); got == started || err != nil {
			t.Errorf("started %v: got %v %v", started, got, err)
		}
		if _, err := os.Stat(dir); os.IsNotExist(err) == started {
			t.Errorf("started %v: %v", started, err)
		}
	}
}

// Other users cannot always look at a process of root. The shell stands in for start_time and kill then.
func TestRunning(t *testing.T) {
	for name, tc := range map[string]struct {
		script string
		want   bool
	}{
		"same process":     {`running $$ "$(start_time $$)"`, true},
		"later process":    {`running $$ earlier`, false},
		"ended":            {`sh -c : & p=$!; wait $p; running $p x`, false},
		"hidden":           {`start_time() { :; }; kill() { echo "kill: Operation not permitted" >&2; return 1; }; running 1 x`, true},
		"hidden and ended": {`start_time() { :; }; kill() { echo "kill: No such process" >&2; return 1; }; running 1 x`, false},
	} {
		err := exec.Command("sh", "-c", jobFunctions+tc.script).Run()
		if (err == nil) != tc.want {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestReadLogKeepsCutCharacters(t *testing.T) {
	s := store{dir: t.TempDir()}
	const id, text = "20270102-030405-abcdef", "中"
	for _, part := range []string{"", text[:2]} {
		if err := errors.Join(os.MkdirAll(filepath.Join(s.dir, id), 0o700), s.appendLog(id, part)); err != nil {
			t.Fatal(err)
		}
	}
	if got, err := s.readLog(id, 0, false); err != nil || *got != (LogPart{}) {
		t.Errorf("half a character has to wait: %+v %v", got, err)
	}
	if err := s.appendLog(id, text[2:]); err != nil {
		t.Fatal(err)
	}
	if got, err := s.readLog(id, 0, false); err != nil || *got != (LogPart{Text: text, Next: 3}) {
		t.Errorf("got %+v %v", got, err)
	}
}

func TestGoneAndForeignRecords(t *testing.T) {
	s, _ := newLab(t)
	for _, id := range []string{"", "..", "../home", "20270102-030405-abcdef"} {
		if _, err := s.Job(id); err == nil {
			t.Errorf("%q must not be found", id)
		}
		if err := s.Delete(id); err == nil {
			t.Errorf("%q must not be deleted", id)
		}
	}
	p, err := poll(context.Background(), remote.Dial(context.Background(), "box", t.TempDir()), "/no/such/folder", "mark", 0, pollLimit)
	if err != nil || !p.Gone {
		t.Errorf("got %+v %v", p, err)
	}
}
