package tools

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"

	"gopkg.in/yaml.v3"
)

const (
	manifestDir = "manifests"
	maxFileSize = 1 << 20
)

// Catalog is the content of a tools folder. A broken manifest does not affect the others.
type Catalog struct {
	Dir    string      `json:"dir"`
	Tools  []*Tool     `json:"tools"`
	Errors []LoadError `json:"errors"`
}

// LoadError says what is wrong with a manifest.
type LoadError struct {
	File    string `json:"file"`
	Message string `json:"message"`
}

// Tool returns the tool with an ID.
func (c *Catalog) Tool(id string) *Tool {
	for _, t := range c.Tools {
		if t.ID == id {
			return t
		}
	}
	return nil
}

// Load reads all manifests below a tools folder, and the files they name.
func Load(dir string) *Catalog {
	c := &Catalog{Dir: dir, Tools: []*Tool{}, Errors: []LoadError{}}
	fail := func(file string, err error) {
		c.Errors = append(c.Errors, LoadError{File: file, Message: err.Error()})
	}
	root, err := openRoot(dir)
	if err != nil {
		fail(dir, err)
		return c
	}
	entries, err := os.ReadDir(filepath.Join(root.dir, manifestDir))
	if err != nil {
		fail(filepath.Join(dir, manifestDir), errors.New("没有找到说明书目录"))
		return c
	}
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), ".") || (!e.IsDir() && e.Type()&fs.ModeSymlink == 0) {
			continue
		}
		name := path.Join(manifestDir, e.Name(), "tool.yaml")
		t, err := root.tool(name)
		if err == nil && c.Tool(t.ID) != nil {
			err = fmt.Errorf("编号 %s 与另一份说明书重复", t.ID)
		}
		if err != nil {
			fail(name, err)
			continue
		}
		c.Tools = append(c.Tools, t)
	}
	return c
}

// root is a folder whose files are trusted: they can run as root on other computers, so nobody else may be able
// to change them.
type root struct{ dir string }

func openRoot(dir string) (*root, error) {
	real, err := filepath.EvalSymlinks(dir)
	if err != nil {
		return nil, errors.New("找不到工具目录")
	}
	info, err := os.Stat(real)
	if err != nil || !info.IsDir() {
		return nil, errors.New("工具目录不是文件夹")
	}
	// Whoever can write to a folder above could replace the whole tools folder.
	for d := filepath.Dir(real); ; d = filepath.Dir(d) {
		info, err := os.Stat(d)
		if err != nil {
			return nil, err
		}
		// In a folder like /tmp, others cannot replace what is not theirs.
		if info.Mode()&fs.ModeSticky != 0 {
			info = withoutWrite{info}
		}
		if err := trusted("上级目录 "+d, info); err != nil {
			return nil, err
		}
		if d == filepath.Dir(d) {
			break
		}
	}
	return &root{dir: real}, trusted(real, info)
}

type withoutWrite struct{ fs.FileInfo }

func (i withoutWrite) Mode() fs.FileMode { return i.FileInfo.Mode() &^ 0o022 }

func trusted(name string, info fs.FileInfo) error {
	if st, ok := info.Sys().(*syscall.Stat_t); ok && st.Uid != 0 && int(st.Uid) != os.Getuid() {
		return fmt.Errorf("%s 属于其他用户", name)
	}
	if info.Mode().Perm()&0o022 != 0 {
		return fmt.Errorf("%s 可以被其他用户修改，请运行 chmod go-w", name)
	}
	return nil
}

// read returns a file below the root. Links may not lead out of it.
func (r *root) read(name string) (string, error) {
	if name == "" || path.IsAbs(name) || path.Clean(name) != name || name == ".." || strings.HasPrefix(name, "../") {
		return "", fmt.Errorf("文件 %q 必须写成工具目录内的相对路径", name)
	}
	real, err := filepath.EvalSymlinks(filepath.Join(r.dir, filepath.FromSlash(name)))
	if err != nil {
		return "", fmt.Errorf("找不到文件 %s", name)
	}
	if !strings.HasPrefix(real, r.dir+string(filepath.Separator)) {
		return "", fmt.Errorf("文件 %s 指向工具目录之外", name)
	}
	for p := filepath.Dir(real); p != r.dir; p = filepath.Dir(p) {
		info, err := os.Stat(p)
		if err != nil {
			return "", err
		}
		if err := trusted(p, info); err != nil {
			return "", err
		}
	}
	f, err := os.Open(real)
	if err != nil {
		return "", err
	}
	defer func() { _ = f.Close() }()
	info, err := f.Stat()
	if err != nil {
		return "", err
	}
	if !info.Mode().IsRegular() {
		return "", fmt.Errorf("%s 不是普通文件", name)
	}
	if err := trusted(name, info); err != nil {
		return "", err
	}
	raw, err := io.ReadAll(io.LimitReader(f, maxFileSize+1))
	if err != nil {
		return "", err
	}
	if len(raw) > maxFileSize {
		return "", fmt.Errorf("文件 %s 太大", name)
	}
	return string(raw), nil
}

// Parse reads the text of a manifest without the files it names.
func Parse(text string) (*Tool, error) {
	t := &Tool{Manifest: text}
	dec := yaml.NewDecoder(strings.NewReader(text))
	dec.KnownFields(true)
	if err := dec.Decode(t); err != nil {
		return nil, fmt.Errorf("格式不对: %w", err)
	}
	if err := dec.Decode(new(any)); !errors.Is(err, io.EOF) {
		return nil, errors.New("一个文件只能有一份说明书")
	}
	t.fillLists()
	return t, t.validate()
}

// fillLists turns the lists that the manifest leaves out into empty ones, since the page goes through all of them.
func (t *Tool) fillLists() {
	fill(&t.Requires.Commands)
	fill(&t.Status.Fields)
	fill(&t.Status.Tables)
	fill(&t.Actions)
	for i := range t.Actions {
		fill(&t.Actions[i].Params)
	}
}

func fill[T any](list *[]T) {
	if *list == nil {
		*list = []T{}
	}
}

func (r *root) tool(name string) (*Tool, error) {
	raw, err := r.read(name)
	if err != nil {
		return nil, err
	}
	t, err := Parse(raw)
	if err != nil {
		return nil, err
	}
	t.Contents = make(map[string]string)
	for _, file := range t.Files {
		if t.Contents[file], err = r.read(file); err != nil {
			return nil, err
		}
	}
	if t.Interpreter, err = interpreter(t.Contents[t.Entry]); err != nil {
		return nil, fmt.Errorf("%s: %w", t.Entry, err)
	}
	if t.ProbeScript, err = r.read(path.Join(path.Dir(name), t.Probe.Script)); err != nil {
		return nil, err
	}
	return t, nil
}

// interpreter returns the program that runs a script. Starting it explicitly also works where temporary files may
// not be executed.
func interpreter(script string) ([]string, error) {
	line, _, _ := strings.Cut(script, "\n")
	command, ok := strings.CutPrefix(line, "#!")
	words := strings.Fields(command)
	if ok && len(words) > 1 && path.Base(words[0]) == "env" {
		words = words[1:]
	}
	if !ok || len(words) == 0 || strings.HasPrefix(words[0], "-") {
		return nil, errors.New("第一行应写明用什么程序运行，例如 #!/usr/bin/env bash")
	}
	return words, nil
}

// Revision is the state of the repository that holds the tools.
type Revision struct {
	Commit string `json:"commit,omitempty"`
	// Dirty tells that files below the tools folder differ from the commit.
	Dirty bool `json:"dirty"`
}

// ReadRevision returns an empty revision for a folder outside of a repository.
func ReadRevision(ctx context.Context, dir string) Revision {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	git := func(args ...string) ([]byte, error) {
		return exec.CommandContext(ctx, "git", append([]string{"--no-optional-locks", "-C", dir}, args...)...).Output()
	}
	commit, err := git("rev-parse", "--short=12", "HEAD")
	if err != nil {
		return Revision{}
	}
	changes, err := git("status", "--porcelain", "--", ".")
	return Revision{Commit: string(bytes.TrimSpace(commit)), Dirty: err != nil || len(changes) > 0}
}

var (
	idPattern      = regexp.MustCompile(`^[a-z][a-z0-9-]{0,39}$`)
	keyPattern     = regexp.MustCompile(`^[a-z][a-z0-9_]{0,39}$`)
	commandPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._+-]*$`)
	flagPattern    = regexp.MustCompile(`^--?[A-Za-z0-9][A-Za-z0-9-]*$`)
	compareOps     = []string{"equals", "not_equals", "gt", "lt"}
)

// reservedIDs are names that the folder of a probe or a job already contains.
var reservedIDs = []string{"common", "files", "log", "pid", "result", "started"}

func (t *Tool) validate() error {
	switch {
	case t.Schema != 1:
		return fmt.Errorf("不支持的格式版本 %d", t.Schema)
	case !idPattern.MatchString(t.ID) || slices.Contains(reservedIDs, t.ID):
		return fmt.Errorf("编号 %q 无效", t.ID)
	case t.Title == "":
		return errors.New("缺少 title")
	case t.Category == "":
		return errors.New("缺少 category")
	case !slices.Contains(t.Files, t.Entry):
		return errors.New("entry 必须是 files 中的一个")
	case t.Probe.Script == "" || path.Base(t.Probe.Script) != t.Probe.Script:
		return errors.New("probe.script 必须是说明书旁边的文件")
	case t.Probe.Root != "" && t.Probe.Root != "optional":
		return fmt.Errorf("probe.root 只能是 optional")
	}
	for _, c := range t.Requires.Commands {
		if !commandPattern.MatchString(c) {
			return fmt.Errorf("命令名 %q 无效", c)
		}
	}
	if err := checkFields("status.fields", t.Status.Fields); err != nil {
		return err
	}
	tables := make(map[string]bool)
	for i := range t.Status.Tables {
		table := &t.Status.Tables[i]
		if !keyPattern.MatchString(table.Key) || tables[table.Key] || table.Label == "" {
			return fmt.Errorf("表格 %q 的编号无效、重复，或者缺少 label", table.Key)
		}
		tables[table.Key] = true
		if err := checkFields("表格 "+table.Key, table.Columns); err != nil {
			return err
		}
		if len(table.ID) == 0 {
			return fmt.Errorf("表格 %s 缺少 id", table.Key)
		}
		for _, key := range table.ID {
			if table.Column(key) == nil {
				return fmt.Errorf("表格 %s 没有列 %q", table.Key, key)
			}
		}
	}
	for _, r := range t.Status.Rules {
		if r.Level != LevelWarn || r.Message == "" {
			return errors.New("rules 的 level 只能是 warn，并且要有 message")
		}
		if err := t.checkTest(nil, "status."+r.Key, r.Op, r.Right, r.Value); err != nil {
			return fmt.Errorf("rules: %w", err)
		}
	}
	actions := make(map[string]bool)
	for i := range t.Actions {
		a := &t.Actions[i]
		if !idPattern.MatchString(a.ID) || actions[a.ID] {
			return fmt.Errorf("动作编号 %q 无效或重复", a.ID)
		}
		actions[a.ID] = true
		if err := t.checkAction(a); err != nil {
			return fmt.Errorf("动作 %s: %w", a.ID, err)
		}
	}
	return nil
}

func checkFields(where string, fields []Field) error {
	seen := make(map[string]bool)
	for _, f := range fields {
		switch {
		case !keyPattern.MatchString(f.Key) || seen[f.Key]:
			return fmt.Errorf("%s: 编号 %q 无效或重复", where, f.Key)
		case f.Label == "":
			return fmt.Errorf("%s: %s 缺少 label", where, f.Key)
		case !slices.Contains(allTypes, f.Type) || f.Type == Select:
			return fmt.Errorf("%s: %s 的类型 %q 无效", where, f.Key, f.Type)
		}
		seen[f.Key] = true
	}
	return nil
}

// checkTest checks a comparison, so that a mistake shows up when loading and not as a refusal later.
func (t *Tool) checkTest(a *Action, left, op, right, fixed string) error {
	typ, err := t.typeOf(a, left)
	if err != nil {
		return err
	}
	if op == "missing" {
		if right != "" || fixed != "" {
			return errors.New("missing 不需要比较的值")
		}
		return nil
	}
	if !slices.Contains(compareOps, op) {
		return fmt.Errorf("不认识的判断 %q", op)
	}
	if (right == "") == (fixed == "") {
		return errors.New("value 和 right 必须且只能写一个")
	}
	if right != "" {
		other, err := t.typeOf(a, right)
		if err != nil {
			return err
		}
		if kindOf(typ) != kindOf(other) {
			return fmt.Errorf("%s 和 %s 不能比较", left, right)
		}
	} else if _, err := parse(typ, fixed); err != nil {
		return fmt.Errorf("%q: %w", fixed, err)
	}
	if (op == "gt" || op == "lt") && kindOf(typ) != "number" && kindOf(typ) != "duration" {
		return fmt.Errorf("%s 不能比较大小", left)
	}
	return nil
}

// kindOf groups the types whose values can be compared with each other.
func kindOf(t Type) string {
	switch t {
	case Int, Size, Bytes:
		return "number"
	case Duration:
		return "duration"
	case IP:
		return "ip"
	}
	return "text"
}

func (t *Tool) checkAction(a *Action) error {
	switch {
	case a.Title == "":
		return errors.New("缺少 title")
	case a.Risk == "disconnect":
		return errors.New("这个版本不支持可能断开 SSH 的动作")
	case !slices.Contains([]string{RiskRead, RiskChange, RiskDanger}, a.Risk):
		return fmt.Errorf("危险级别 %q 无效", a.Risk)
	case a.Risk == RiskDanger && a.Warning == "":
		return errors.New("danger 动作必须用 warning 说明后果")
	case a.Row != "" && t.Table(a.Row) == nil:
		return fmt.Errorf("没有表格 %q", a.Row)
	case len(a.Steps) == 0:
		return errors.New("缺少 steps")
	}
	if a.Preview != nil {
		if len(a.Preview.Append) == 0 {
			return errors.New("preview 缺少 append")
		}
		for _, flag := range a.Preview.Append {
			if !flagPattern.MatchString(flag) {
				return fmt.Errorf("preview 的参数 %q 无效", flag)
			}
		}
	}
	if err := t.checkParams(a); err != nil {
		return err
	}
	for i := range a.Conditions {
		c := &a.Conditions[i]
		if c.Level == "" {
			c.Level = LevelBlock
		}
		if (c.Level != LevelBlock && c.Level != LevelWarn) || c.Message == "" {
			return errors.New("conditions 的 level 只能是 block 或 warn，并且要有 message")
		}
		if err := t.checkTest(a, c.Left, c.Op, c.Right, c.Value); err != nil {
			return fmt.Errorf("conditions: %w", err)
		}
	}
	for _, step := range a.Steps {
		if len(step) == 0 {
			return errors.New("步骤不能为空")
		}
		for _, arg := range step {
			if err := t.checkArg(a, arg); err != nil {
				return err
			}
		}
	}
	for _, e := range a.Expect {
		if err := t.checkExpect(a, e); err != nil {
			return fmt.Errorf("expect: %w", err)
		}
	}
	return nil
}

func (t *Tool) checkParams(a *Action) error {
	seen := make(map[string]bool)
	for i := range a.Params {
		p := &a.Params[i]
		switch {
		case !keyPattern.MatchString(p.Name) || seen[p.Name]:
			return fmt.Errorf("参数名 %q 无效或重复", p.Name)
		case p.Label == "":
			return fmt.Errorf("参数 %s 缺少 label", p.Name)
		case !slices.Contains(allTypes, p.Type) || p.Type == Bytes:
			return fmt.Errorf("参数 %s 的类型 %q 无效", p.Name, p.Type)
		case (p.Type == Select) != (len(p.Options) > 0):
			return fmt.Errorf("参数 %s: options 只用于 select，并且不能为空", p.Name)
		case p.Secret && (p.Type != Text || p.Current != "" || p.Default != ""):
			return fmt.Errorf("参数 %s: secret 只用于没有初始值的文本", p.Name)
		case p.Current != "" && t.Field(p.Current) == nil:
			return fmt.Errorf("参数 %s: 没有状态字段 %q", p.Name, p.Current)
		case strings.HasPrefix(p.None, "-"):
			return fmt.Errorf("参数 %s: none 不能以 - 开头", p.Name)
		}
		seen[p.Name] = true
		for _, limit := range []string{p.Min, p.Max} {
			if k := kindOf(p.Type); limit != "" && k != "number" && k != "duration" {
				return fmt.Errorf("参数 %s 不能有 min 或 max", p.Name)
			}
			if limit != "" {
				if _, err := parse(p.Type, limit); err != nil {
					return fmt.Errorf("参数 %s: %w", p.Name, err)
				}
			}
		}
		if p.Default != "" {
			if _, err := p.checkInput(p.Default); err != nil {
				return fmt.Errorf("参数 %s 的默认值无效: %w", p.Name, err)
			}
		}
	}
	return nil
}

func (t *Tool) checkArg(a *Action, arg Arg) error {
	switch {
	case arg.Row != "":
		_, err := t.typeOf(a, "row."+arg.Row)
		return err
	case arg.Param != "":
		p := a.Param(arg.Param)
		switch {
		case p == nil:
			return fmt.Errorf("没有参数 %q", arg.Param)
		case arg.Flag != "" && !flagPattern.MatchString(arg.Flag):
			return fmt.Errorf("选项 %q 无效", arg.Flag)
		case arg.Flag == "" && p.Type == Bool:
			return fmt.Errorf("参数 %s 是布尔值，需要 flag", p.Name)
		case arg.Flag == "" && !p.Required && p.None == "":
			// Leaving it out would shift the arguments after it.
			return fmt.Errorf("参数 %s 没有 flag，必须是 required 或者写明 none", p.Name)
		}
	case !utf8.ValidString(arg.Text) || strings.ContainsAny(arg.Text, "\x00\r\n"):
		return errors.New("步骤中的文本不能包含换行")
	}
	return nil
}

func (t *Tool) checkExpect(a *Action, e Expect) error {
	if e.Table != "" {
		table := t.Table(e.Table)
		if table == nil || e.Key != "" || (len(e.Has) == 0) == (len(e.Lacks) == 0) {
			return errors.New("table 需要存在，并且带有 has 或 lacks")
		}
		for _, want := range []map[string]string{e.Has, e.Lacks} {
			for key, raw := range want {
				c := table.Column(key)
				if c == nil {
					return fmt.Errorf("表格 %s 没有列 %q", e.Table, key)
				}
				if !isRef(raw) {
					if _, err := parse(c.Type, raw); err != nil {
						return fmt.Errorf("%q: %w", raw, err)
					}
				} else if typ, err := t.typeOf(a, raw); err != nil {
					return err
				} else if kindOf(typ) != kindOf(c.Type) {
					return fmt.Errorf("%s 和列 %s 的类型不同，不能比较", raw, key)
				}
			}
		}
		return nil
	}
	if e.EqualsParam != "" {
		if e.Op != "" || e.Right != "" || e.Value != "" {
			return errors.New("equals_param 不能和其他判断一起使用")
		}
		if p := a.Param(e.EqualsParam); p == nil || p.Secret {
			return fmt.Errorf("没有参数 %q，或者它是 secret", e.EqualsParam)
		}
		return t.checkTest(a, "status."+e.Key, "equals", "param."+e.EqualsParam, "")
	}
	return t.checkTest(a, "status."+e.Key, e.Op, e.Right, e.Value)
}
