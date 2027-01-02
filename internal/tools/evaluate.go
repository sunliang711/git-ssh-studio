package tools

import (
	"fmt"
	"maps"
	"slices"
	"strings"
)

// State is what a probe found out.
type State struct {
	Host   map[string]string
	Values map[string]string
	Tables map[string][][]string
	// Truncated names the tables that were too long to report in full.
	Truncated map[string]bool
	// Read tells whether the probe of the tool worked, and Elevated whether it ran as root.
	Read     bool
	Elevated bool
}

// Env is everything a condition can refer to.
type Env struct {
	State
	Params map[string]string
	Row    map[string]string
}

// hostTypes are the facts of a computer that manifests may use.
var hostTypes = map[string]Type{
	"system": Text, "os": Text, "kernel": Text, "arch": Text, "user": Text, "machine_id": Text,
	"uptime_seconds": Int, "cpus": Int, "memory_total": Bytes, "memory_available": Bytes,
	"disk_total": Bytes, "disk_free": Bytes, "container": Bool, "ssh_client_ip": IP,
}

// typeOf returns the type of what a reference leads to.
func (t *Tool) typeOf(a *Action, ref string) (Type, error) {
	scope, key := splitRef(ref)
	switch scope {
	case "host":
		if typ, ok := hostTypes[key]; ok {
			return typ, nil
		}
	case "status":
		if f := t.Field(key); f != nil {
			return f.Type, nil
		}
	case "param":
		if a != nil {
			if p := a.Param(key); p != nil {
				return p.Type, nil
			}
		}
	case "row":
		if a != nil && a.Row != "" {
			if c := t.Table(a.Row).Column(key); c != nil {
				return c.Type, nil
			}
		}
	}
	return "", fmt.Errorf("找不到 %s", ref)
}

// lookup returns what a reference leads to. known is false when the value may exist but could not be read.
func (t *Tool) lookup(env Env, ref string) (raw string, known bool) {
	scope, key := splitRef(ref)
	switch scope {
	case "host":
		raw = env.Host[key]
		// Every fact exists, so one that is absent could not be read.
		return raw, raw != ""
	case "status":
		f := t.Field(key)
		raw = env.Values[key]
		return raw, f != nil && env.Read && (raw != "" || !f.Root || env.Elevated)
	case "param":
		return env.Params[key], env.Params != nil
	case "row":
		return env.Row[key], env.Row != nil
	}
	return "", false
}

type answer int

const (
	unknown answer = iota
	no
	yes
)

func toAnswer(ok bool) answer {
	if ok {
		return yes
	}
	return no
}

// test compares a value with another one or with fixed text. What cannot be read or compared is unknown.
func (t *Tool) test(a *Action, env Env, left, op, right, fixed string) answer {
	raw, known := t.lookup(env, left)
	if !known {
		return unknown
	}
	if op == "missing" {
		return toAnswer(raw == "")
	}
	leftType, err := t.typeOf(a, left)
	if err != nil || raw == "" {
		return unknown
	}
	otherRaw, otherType := fixed, leftType
	if right != "" {
		if otherRaw, known = t.lookup(env, right); !known || otherRaw == "" {
			return unknown
		}
		if otherType, err = t.typeOf(a, right); err != nil {
			return unknown
		}
	}
	x, err := parse(leftType, raw)
	if err != nil {
		return unknown
	}
	y, err := parse(otherType, otherRaw)
	if err != nil {
		return unknown
	}
	switch op {
	case "equals":
		return toAnswer(x.equal(y))
	case "not_equals":
		return toAnswer(!x.equal(y))
	}
	c, ok := x.compare(y)
	if !ok {
		return unknown
	}
	return toAnswer((op == "gt" && c > 0) || (op == "lt" && c < 0))
}

// Issue is something to know about an action or a computer.
type Issue struct {
	Level   string `json:"level"`
	Message string `json:"message"`
	hide    bool
	unknown bool
}

// Levels of issues.
const (
	LevelBlock = "block"
	LevelWarn  = "warn"
)

// Check returns the conditions of an action that do not hold. Without parameters, those about them are left out.
func (t *Tool) Check(a *Action, env Env) []Issue {
	var out []Issue
	for _, c := range a.Conditions {
		if env.Params == nil && (strings.HasPrefix(c.Left, "param.") || strings.HasPrefix(c.Right, "param.")) {
			continue
		}
		if got := t.test(a, env, c.Left, c.Op, c.Right, c.Value); got != yes {
			out = append(out, Issue{Level: c.Level, Message: c.Message, hide: c.Hide, unknown: got == unknown})
		}
	}
	return out
}

// Offer tells whether to offer an action, and why it cannot be used right now. Without root, what could not be read
// does not count: the action asks for the password and is checked again.
func (t *Tool) Offer(a *Action, env Env) (offered bool, reason string) {
	env.Params = nil
	for _, issue := range t.Check(a, env) {
		if issue.unknown && !env.Elevated {
			continue
		}
		if issue.hide {
			return false, ""
		}
		if issue.Level == LevelBlock && reason == "" {
			reason = issue.Message
		}
	}
	return true, reason
}

// Alerts returns the rules that apply to a state.
func (t *Tool) Alerts(s State) []Issue {
	var out []Issue
	for _, r := range t.Status.Rules {
		if t.test(nil, Env{State: s}, "status."+r.Key, r.Op, r.Right, r.Value) == yes {
			out = append(out, Issue{Level: r.Level, Message: r.Message})
		}
	}
	return out
}

// Guards returns the values that must not change between preview and execution.
func (t *Tool) Guards(a *Action, env Env) map[string]string {
	out := make(map[string]string)
	add := func(prefix string, fields []Field, values map[string]string) {
		for _, f := range fields {
			if f.Guard {
				out[prefix+f.Key] = values[f.Key]
			}
		}
	}
	add("status.", t.Status.Fields, env.Values)
	if a.Row != "" {
		add("row.", t.Table(a.Row).Columns, env.Row)
	}
	return out
}

// Result is the outcome of one check after an action.
type Result struct {
	Label  string `json:"label"`
	Want   string `json:"want"`
	Got    string `json:"got"`
	Passed bool   `json:"passed"`
}

// Verify compares the state after an action with what the manifest expects. env holds the parameters and the row
// from before.
func (t *Tool) Verify(a *Action, env Env, after State) []Result {
	now := Env{State: after, Params: env.Params, Row: env.Row}
	var out []Result
	for _, e := range a.Expect {
		if e.Table != "" {
			out = append(out, t.verifyRow(a, e, now))
			continue
		}
		f := t.Field(e.Key)
		ref := "status." + e.Key
		got, known := t.lookup(now, ref)
		r := Result{Label: f.Label, Got: got}
		if !known {
			r.Got = "读不到"
		}
		op, right, fixed := e.Op, e.Right, e.Value
		if e.EqualsParam != "" {
			op, right = "equals", "param."+e.EqualsParam
			// A parameter left empty asks for the field to be unset.
			if env.Params[e.EqualsParam] == "" {
				op, right = "missing", ""
			}
		}
		r.Want = fixed
		if right != "" {
			r.Want, _ = t.lookup(now, right)
		}
		switch op {
		case "missing":
			r.Want = "未设置"
		case "not_equals":
			r.Want = "不是 " + r.Want
		case "gt":
			r.Want = "大于 " + r.Want
		case "lt":
			r.Want = "小于 " + r.Want
		}
		r.Passed = t.test(a, now, ref, op, right, fixed) == yes
		out = append(out, r)
	}
	return out
}

func (t *Tool) verifyRow(a *Action, e Expect, now Env) Result {
	table := t.Table(e.Table)
	lacks := len(e.Lacks) > 0
	cells := e.Has
	if lacks {
		cells = e.Lacks
	}
	var parts []string
	want := make(map[string]value, len(cells))
	usable := true
	for _, key := range slices.Sorted(maps.Keys(cells)) {
		text := t.resolve(now, cells[key])
		parts = append(parts, text)
		v, err := parse(table.Column(key).Type, text)
		usable = usable && err == nil && text != ""
		want[key] = v
	}
	row := strings.Join(parts, " ")
	r := Result{Label: table.Label, Want: "包含 " + row, Got: "读不到"}
	if lacks {
		r.Want = "不包含 " + row
	}
	// What is looked for must be known, or its absence would prove nothing.
	if !usable || !now.Read || (table.Root && !now.Elevated) {
		return r
	}
	found := slices.ContainsFunc(now.Tables[e.Table], func(row []string) bool {
		values := table.RowValues(row)
		for key, v := range want {
			if got, err := parse(table.Column(key).Type, values[key]); err != nil || !got.equal(v) {
				return false
			}
		}
		return true
	})
	switch {
	case found:
		r.Got = "包含 " + row
	case now.Truncated[e.Table]:
		return r
	default:
		r.Got = "不包含 " + row
	}
	r.Passed = found != lacks
	return r
}

func isRef(s string) bool {
	scope, key := splitRef(s)
	return key != "" && slices.Contains([]string{"host", "status", "param", "row"}, scope)
}

// resolve returns fixed text, or what a reference leads to.
func (t *Tool) resolve(env Env, s string) string {
	if isRef(s) {
		v, _ := t.lookup(env, s)
		return v
	}
	return s
}

// ReadParams checks the input of an action. Every parameter of the action is in the result.
func (a *Action) ReadParams(input map[string]string) (map[string]string, error) {
	out := make(map[string]string, len(a.Params))
	for name := range input {
		if a.Param(name) == nil {
			return nil, fmt.Errorf("没有参数 %q", name)
		}
	}
	for i := range a.Params {
		p := &a.Params[i]
		v, err := p.checkInput(input[p.Name])
		if err != nil {
			return nil, err
		}
		out[p.Name] = v
	}
	return out, nil
}

const hidden = "••••••"

// Commands builds the arguments of every step. Each element becomes exactly one argument. shown is for people and
// hides secrets.
func (a *Action) Commands(params, row map[string]string) (run, shown [][]string, err error) {
	for _, step := range a.Steps {
		var args, visible []string
		for _, arg := range step {
			v, mask := arg.Text, ""
			switch {
			case arg.Row != "":
				v = row[arg.Row]
				if v == "" {
					return nil, nil, fmt.Errorf("所选的行没有 %s", arg.Row)
				}
			case arg.Param != "":
				p := a.Param(arg.Param)
				v = params[arg.Param]
				if p.Secret {
					mask = hidden
				}
				if p.Type == Bool {
					if v == "true" {
						args, visible = append(args, arg.Flag), append(visible, arg.Flag)
					}
					continue
				}
				if v == "" {
					if v, mask = p.None, ""; v == "" {
						continue
					}
				}
				if arg.Flag != "" {
					args, visible = append(args, arg.Flag), append(visible, arg.Flag)
				}
			}
			// Input must not turn into an option.
			if arg.Text == "" && strings.HasPrefix(v, "-") {
				if mask != "" {
					v = mask
				}
				return nil, nil, fmt.Errorf("%q 不能以 - 开头", v)
			}
			args = append(args, v)
			if mask != "" {
				v = mask
			}
			visible = append(visible, v)
		}
		run, shown = append(run, args), append(shown, visible)
	}
	return run, shown, nil
}
