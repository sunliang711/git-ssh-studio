// Package tools holds the scripts for other computers and the manifests that describe them: what they show about a
// computer, what they can change, and when that is allowed. It never runs anything itself.
package tools

import (
	"fmt"
	"slices"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

// Tool is one manifest.
type Tool struct {
	Schema   int      `yaml:"schema" json:"-"`
	ID       string   `yaml:"id" json:"id"`
	Title    string   `yaml:"title" json:"title"`
	Category string   `yaml:"category" json:"category"`
	Files    []string `yaml:"files" json:"files"`
	Entry    string   `yaml:"entry" json:"entry"`
	Requires Requires `yaml:"requires" json:"requires"`
	Probe    Probe    `yaml:"probe" json:"-"`
	Status   Status   `yaml:"status" json:"status"`
	Actions  []Action `yaml:"actions" json:"actions"`

	// Contents holds the files as they were when the manifest was read, and ProbeScript the probe.
	Contents    map[string]string `yaml:"-" json:"-"`
	ProbeScript string            `yaml:"-" json:"-"`
	Interpreter []string          `yaml:"-" json:"-"`
	// Manifest is the text this was read from.
	Manifest string `yaml:"-" json:"-"`
}

// Requires lists what the computer must have.
type Requires struct {
	Commands []string `yaml:"commands" json:"commands"`
}

// Probe is the script that reads the state.
type Probe struct {
	Script string `yaml:"script"`
	// Root is "optional" when root sees more.
	Root    string  `yaml:"root"`
	Timeout timeout `yaml:"timeout"`
}

// Status describes what the probe reports.
type Status struct {
	Fields []Field `yaml:"fields" json:"fields"`
	Tables []Table `yaml:"tables" json:"tables"`
	Rules  []Rule  `yaml:"rules" json:"-"`
}

// Field is a single value, or a column of a table.
type Field struct {
	Key   string `yaml:"key" json:"key"`
	Label string `yaml:"label" json:"label"`
	Type  Type   `yaml:"type" json:"type"`
	// Compare shows the field when computers are compared.
	Compare bool `yaml:"compare" json:"compare"`
	// Guard makes a plan invalid when the value has changed since the preview.
	Guard bool `yaml:"guard" json:"-"`
	// Root marks what only root can read.
	Root bool `yaml:"root" json:"root"`
}

// Table is a list the probe reports. ID names the columns that tell its rows apart.
type Table struct {
	Key     string   `yaml:"key" json:"key"`
	Label   string   `yaml:"label" json:"label"`
	Columns []Field  `yaml:"columns" json:"columns"`
	ID      []string `yaml:"id" json:"id"`
	Root    bool     `yaml:"root" json:"root"`
}

// Rule draws attention to a value.
type Rule struct {
	Level   string `yaml:"level"`
	Key     string `yaml:"key"`
	Op      string `yaml:"op"`
	Value   string `yaml:"value"`
	Right   string `yaml:"right"`
	Message string `yaml:"message"`
}

// Risk levels of actions.
const (
	RiskRead   = "read"
	RiskChange = "change"
	RiskDanger = "danger"
)

// Action is something the tool can do.
type Action struct {
	ID    string `yaml:"id" json:"id"`
	Title string `yaml:"title" json:"title"`
	Risk  string `yaml:"risk" json:"risk"`
	// Warning is shown before the action is confirmed.
	Warning string  `yaml:"warning" json:"warning,omitempty"`
	Root    bool    `yaml:"root" json:"root"`
	Timeout timeout `yaml:"timeout" json:"-"`
	// Row names the table whose rows the action is for.
	Row        string      `yaml:"row" json:"row,omitempty"`
	Conditions []Condition `yaml:"conditions" json:"-"`
	Params     []Param     `yaml:"params" json:"params"`
	Steps      [][]Arg     `yaml:"steps" json:"-"`
	Preview    *Preview    `yaml:"preview" json:"-"`
	Expect     []Expect    `yaml:"expect" json:"-"`
}

// Preview runs the steps with more arguments, so that they only say what they would do.
type Preview struct {
	Append []string `yaml:"append"`
	Root   bool     `yaml:"root"`
}

// Param is an input of an action.
type Param struct {
	Name     string   `yaml:"name" json:"name"`
	Label    string   `yaml:"label" json:"label"`
	Type     Type     `yaml:"type" json:"type"`
	Help     string   `yaml:"help" json:"help,omitempty"`
	Options  []Option `yaml:"options" json:"options,omitempty"`
	Required bool     `yaml:"required" json:"required"`
	// Current names the status field that fills in the form, Default what does when it is unknown.
	Current string `yaml:"current" json:"current,omitempty"`
	Default string `yaml:"default" json:"default,omitempty"`
	// None is passed to the script when the parameter is left empty. Without it the option is left out.
	None   string `yaml:"none" json:"none,omitempty"`
	Min    string `yaml:"min" json:"min,omitempty"`
	Max    string `yaml:"max" json:"max,omitempty"`
	Secret bool   `yaml:"secret" json:"secret,omitempty"`
}

// Option is a choice of a select parameter.
type Option struct {
	Value string `yaml:"value" json:"value"`
	Label string `yaml:"label" json:"label"`
}

// Condition must hold for an action to run. Left and Right are references such as status.max_use.
type Condition struct {
	Left    string `yaml:"left"`
	Op      string `yaml:"op"`
	Right   string `yaml:"right"`
	Value   string `yaml:"value"`
	Level   string `yaml:"level"`
	Message string `yaml:"message"`
	// Hide leaves the action out while the condition does not hold, instead of explaining it.
	Hide bool `yaml:"hide"`
}

// Expect is a check after the action: of a field, or of whether a table has a row.
type Expect struct {
	Key         string            `yaml:"key"`
	EqualsParam string            `yaml:"equals_param"`
	Op          string            `yaml:"op"`
	Value       string            `yaml:"value"`
	Right       string            `yaml:"right"`
	Table       string            `yaml:"table"`
	Has         map[string]string `yaml:"has"`
	Lacks       map[string]string `yaml:"lacks"`
}

// Arg is an argument of a step: fixed text, a parameter, or a column of the chosen row.
type Arg struct {
	Text  string
	Param string
	Flag  string
	Row   string
}

// UnmarshalYAML accepts plain text or a mapping. It checks the keys itself, since the decoder does not do so here.
func (a *Arg) UnmarshalYAML(n *yaml.Node) error {
	if n.Kind == yaml.ScalarNode {
		a.Text = n.Value
		if a.Text == "" {
			return fmt.Errorf("第 %d 行: 参数不能为空", n.Line)
		}
		return nil
	}
	if n.Kind != yaml.MappingNode {
		return fmt.Errorf("第 %d 行: 参数应为文本，或 {param, flag}、{row}", n.Line)
	}
	for i := 0; i+1 < len(n.Content); i += 2 {
		v := n.Content[i+1].Value
		switch key := n.Content[i].Value; {
		case v == "":
			return fmt.Errorf("第 %d 行: %s 不能为空", n.Line, key)
		case key == "param":
			a.Param = v
		case key == "flag":
			a.Flag = v
		case key == "row":
			a.Row = v
		default:
			return fmt.Errorf("第 %d 行: 不认识的字段 %s", n.Line, key)
		}
	}
	if (a.Param == "") == (a.Row == "") || (a.Row != "" && a.Flag != "") {
		return fmt.Errorf("第 %d 行: 参数应为 {param, flag} 或 {row}", n.Line)
	}
	return nil
}

type timeout time.Duration

func (t *timeout) UnmarshalYAML(n *yaml.Node) error {
	d, err := time.ParseDuration(n.Value)
	if err != nil || d < time.Second || d > 24*time.Hour {
		return fmt.Errorf("第 %d 行: 时限应在 1 秒到 24 小时之间，例如 10s 或 5m", n.Line)
	}
	*t = timeout(d)
	return nil
}

// Duration returns the time limit, or the given one when the manifest has none.
func (t timeout) Duration(otherwise time.Duration) time.Duration {
	if t == 0 {
		return otherwise
	}
	return time.Duration(t)
}

// Action returns the action with an ID.
func (t *Tool) Action(id string) *Action {
	for i := range t.Actions {
		if t.Actions[i].ID == id {
			return &t.Actions[i]
		}
	}
	return nil
}

// Table returns the table with a key.
func (t *Tool) Table(key string) *Table {
	for i := range t.Status.Tables {
		if t.Status.Tables[i].Key == key {
			return &t.Status.Tables[i]
		}
	}
	return nil
}

// Field returns the status field with a key.
func (t *Tool) Field(key string) *Field { return find(t.Status.Fields, key) }

// Column returns the column with a key.
func (t *Table) Column(key string) *Field { return find(t.Columns, key) }

func find(fields []Field, key string) *Field {
	for i := range fields {
		if fields[i].Key == key {
			return &fields[i]
		}
	}
	return nil
}

// Param returns the parameter with a name.
func (a *Action) Param(name string) *Param {
	for i := range a.Params {
		if a.Params[i].Name == name {
			return &a.Params[i]
		}
	}
	return nil
}

// RowValues names the cells of a row.
func (t *Table) RowValues(row []string) map[string]string {
	out := make(map[string]string, len(t.Columns))
	for i, c := range t.Columns {
		if i < len(row) && row[i] != "" {
			out[c.Key] = row[i]
		}
	}
	return out
}

// FindRow returns the row that the ID columns of want describe, or nil.
func (t *Table) FindRow(rows [][]string, want map[string]string) map[string]string {
	for _, row := range rows {
		values := t.RowValues(row)
		if !slices.ContainsFunc(t.ID, func(key string) bool { return values[key] == "" || values[key] != want[key] }) {
			return values
		}
	}
	return nil
}

func splitRef(ref string) (scope, key string) {
	scope, key, _ = strings.Cut(ref, ".")
	return scope, key
}
