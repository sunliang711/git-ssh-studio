package gitprofile

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"ops-studio/internal/gitcfg"
)

// Layer choices offered when importing a setting.
const (
	choiceCommon  = "common"
	choiceMachine = "machine"
	choiceSkip    = "skip"
)

// ImportItem is one setting found in this computer's ~/.gitconfig.
type ImportItem struct {
	ID         string   `json:"id"`
	Section    string   `json:"section"`
	Subsection string   `json:"subsection,omitempty"`
	Key        string   `json:"key"`
	Values     []string `json:"values"`
	// Files names the attached files that travel with the setting.
	Files     []string `json:"files"`
	Suggested string   `json:"suggested"`
	Reason    string   `json:"reason,omitempty"`
	// Blocked explains why the setting cannot be stored at all.
	Blocked string `json:"blocked,omitempty"`
}

// ImportPreview lists importable settings and everything the import changes or leaves out.
type ImportPreview struct {
	Items    []ImportItem `json:"items"`
	Warnings []string     `json:"warnings"`
}

// ImportRequest stores the chosen settings. Choices maps item IDs to "common" or "machine".
type ImportRequest struct {
	Machine string            `json:"machine"`
	Choices map[string]string `json:"choices"`
}

// collector flattens config files into portable entries, gathering the files they point at.
type collector struct {
	svc *Service
	// files maps attachment names to contents.
	files map[string]string
	// bySource remembers which attachment a source file became.
	bySource map[string]string
	// nameTaken reports whether a name already belongs to a different setting in the store.
	nameTaken func(name, owner string) bool
	warnings  []string
	blocked   map[string]string
}

// read lists entries of a config file with plain includes resolved by git itself.
func (c *collector) read(file string) ([]originEntry, error) {
	// An empty directory outside any repository keeps gitdir: and onbranch: conditions from matching.
	tmp, err := os.MkdirTemp("", "opsctl-git-import-*")
	if err != nil {
		return nil, err
	}
	defer func() { _ = os.RemoveAll(tmp) }()
	cmd := exec.Command("git", "config", "--file", file, "--includes", "--show-origin", "--list", "-z")
	cmd.Dir = tmp
	cmd.Env = gitEnv(c.svc.Paths.HomeDir)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		return nil, fmt.Errorf("读取 %s 失败: %s", c.svc.Paths.CollapseHome(file), strings.TrimSpace(stderr.String()))
	}
	return parseOriginList(string(out)), nil
}

// collect returns portable entries of file. owner is the top-level setting the file belongs to, empty
// for ~/.gitconfig itself, whose entries own their attachments.
func (c *collector) collect(file, owner string) ([]gitcfg.ConfigEntry, error) {
	raw, err := c.read(file)
	if err != nil {
		return nil, err
	}
	managed := filepath.Join(c.svc.Paths.HomeDir, filepath.FromSlash(managedFileRel))
	var out []gitcfg.ConfigEntry
	for _, e := range raw {
		// Settings that come from an installed profile are already in the store.
		if filepath.Clean(e.Origin) == managed || (isSection(e.Section, "include") && e.Subsection == "") {
			continue
		}
		entry := e.ConfigEntry
		entryOwner := owner
		if owner == "" {
			entryOwner = entryID(entry)
		}
		if reason := secretInEntry(entry); reason != "" {
			if owner == "" {
				c.blocked[entryOwner] = reason
			} else {
				c.warnings = append(c.warnings, fmt.Sprintf("%s 里的 %s %s，没有带上", c.svc.Paths.CollapseHome(file), entryID(entry), reason))
				continue
			}
		}
		entry.Value = c.portableValue(entry, filepath.Dir(e.Origin), entryOwner)
		out = append(out, entry)
	}
	return out, nil
}

// portableValue rewrites path settings so they mean the same thing on another computer.
func (c *collector) portableValue(e gitcfg.ConfigEntry, baseDir, owner string) string {
	id := entryID(e)
	isInclude := isSection(e.Section, "includeIf") && strings.EqualFold(e.Key, "path")
	switch {
	case isInclude, id == "core.excludesfile", id == "core.attributesfile", id == "commit.template", id == "gpg.ssh.allowedsignersfile":
		file := c.svc.Paths.ExpandHome(e.Value)
		if !filepath.IsAbs(file) {
			if !isInclude {
				return e.Value
			}
			file = filepath.Join(baseDir, file)
		}
		name, err := c.attach(filepath.Clean(file), owner, isInclude)
		if err != nil {
			c.warnings = append(c.warnings, fmt.Sprintf("%s 指向的文件没有带上：%v", id, err))
			return c.installedRefs(c.svc.Paths.CollapseHome(file))
		}
		return fileRefPrefix + name
	case isPathSetting(id) && filepath.IsAbs(e.Value):
		return c.installedRefs(c.svc.Paths.CollapseHome(e.Value))
	}
	return c.installedRefs(e.Value)
}

// installedRefs turns paths of installed attachments back into references. The files themselves are in
// the store already.
func (c *collector) installedRefs(value string) string {
	for _, home := range []string{"~", c.svc.Paths.HomeDir} {
		value = strings.ReplaceAll(value, home+"/"+managedFiles+"/", fileRefPrefix)
	}
	return value
}

func isPathSetting(id string) bool {
	switch id {
	case "core.hookspath", "init.templatedir", "user.signingkey", "gpg.program", "gpg.ssh.program",
		"http.sslcainfo", "http.sslcert", "core.editor", "core.pager":
		return true
	}
	return false
}

func (c *collector) attach(file, owner string, isConfig bool) (string, error) {
	if name, ok := c.bySource[file]; ok {
		return name, nil
	}
	display := c.svc.Paths.CollapseHome(file)
	info, err := os.Stat(file)
	if err != nil {
		return "", fmt.Errorf("%s 不存在或无法读取", display)
	}
	if !info.Mode().IsRegular() || c.svc.Paths.IsSensitivePath(file) {
		return "", fmt.Errorf("%s 不是可以携带的文本文件", display)
	}
	if info.Size() > maxFileBytes {
		return "", fmt.Errorf("%s 超过 %d KB", display, maxFileBytes>>10)
	}
	name := c.pickName(filepath.Base(file), owner, isConfig)
	c.bySource[file] = name
	var content string
	if isConfig {
		entries, err := c.collect(file, owner)
		if err != nil {
			delete(c.bySource, file)
			return "", err
		}
		content = gitcfg.RenderEntries(entries)
	} else {
		raw, err := os.ReadFile(file)
		if err != nil {
			delete(c.bySource, file)
			return "", err
		}
		content = withFinalNewline(string(raw))
	}
	if err := checkFileContent(name, content); err != nil {
		delete(c.bySource, file)
		return "", err
	}
	c.files[name] = content
	return name, nil
}

var unsafeNameChars = regexp.MustCompile(`[^A-Za-z0-9._-]+`)

func (c *collector) pickName(base, owner string, isConfig bool) string {
	base = strings.TrimLeft(unsafeNameChars.ReplaceAllString(base, "-"), ".")
	ext := ""
	if isConfig {
		ext = ".gitconfig"
		base = strings.TrimSuffix(base, ext)
	}
	if base == "" {
		base = "file"
	}
	if len(base) > 80 {
		base = base[:80]
	}
	used := func(name string) bool {
		for _, n := range c.bySource {
			if strings.EqualFold(n, name) {
				return true
			}
		}
		return c.nameTaken(name, owner)
	}
	name := base + ext
	for i := 2; used(name); i++ {
		name = fmt.Sprintf("%s-%d%s", base, i, ext)
	}
	return name
}

type importData struct {
	store    string
	common   *Layer
	machine  *Layer // nil when the machine layer does not exist yet
	settings []setting
	collector
}

func (s *Service) collectImport(machine string) (*importData, error) {
	store, err := s.storeDir()
	if err != nil {
		return nil, err
	}
	d := &importData{store: store}
	if d.common, err = s.loadLayer(store, ""); err != nil {
		return nil, err
	}
	if machine != "" {
		l, err := s.loadLayer(store, machine)
		if err != nil && !errors.Is(err, ErrNotFound) {
			return nil, err
		}
		d.machine = l
	}
	for _, l := range []*Layer{d.common, d.machine} {
		if l != nil && l.Problem != "" {
			return nil, fmt.Errorf("%s %s，请先修好再导入", layerLabel(l.Machine), l.Problem)
		}
	}
	d.collector = collector{
		svc:      s,
		files:    make(map[string]string),
		bySource: make(map[string]string),
		blocked:  make(map[string]string),
		warnings: []string{},
		nameTaken: func(name, owner string) bool {
			for _, l := range []*Layer{d.common, d.machine} {
				if l == nil {
					continue
				}
				if f, ok := l.file(name); ok && !slices.Contains(f.UsedBy, owner) {
					return true
				}
			}
			return false
		},
	}
	if _, err := os.Stat(s.Paths.GitConfig); errors.Is(err, os.ErrNotExist) {
		return d, nil
	}
	entries, err := d.collect(s.Paths.GitConfig, "")
	if err != nil {
		return nil, err
	}
	d.settings = groupEntries(entries)
	return d, nil
}

func (d *importData) fileNames(item setting) []string {
	names, _ := referencedFiles(strings.Join(item.Values, "\n"), func(name string) (string, bool) {
		content, ok := d.files[name]
		return content, ok
	})
	return names
}

// sameIn reports whether layer already holds the setting with identical values and files.
func (d *importData) sameIn(l *Layer, item setting) (exists, same bool) {
	if l == nil {
		return false, false
	}
	have, ok := settingsByID(l.Entries)[item.ID]
	if !ok {
		return false, false
	}
	if !slices.Equal(have.Values, item.Values) {
		return true, false
	}
	for _, name := range d.fileNames(item) {
		if f, ok := l.file(name); !ok || f.Content != d.files[name] {
			return true, false
		}
	}
	return true, true
}

// belongsToMachine guesses which settings usually differ between computers.
func belongsToMachine(id string) bool {
	for _, prefix := range []string{"user.email", "user.signingkey", "gpg.", "credential.", "http.", "https.", "safe.", "includeif.", "sendemail."} {
		if strings.HasPrefix(id, prefix) {
			return true
		}
	}
	switch id {
	case "commit.gpgsign", "tag.gpgsign", "core.sshcommand", "core.hookspath", "init.templatedir":
		return true
	}
	return false
}

func (d *importData) suggest(item setting) (choice, reason string) {
	if exists, same := d.sameIn(d.machine, item); same {
		return choiceSkip, "机器层里已经有相同设置"
	} else if exists {
		return choiceMachine, "机器层里的旧值会被替换"
	}
	if exists, same := d.sameIn(d.common, item); same {
		return choiceSkip, "公共层里已经有相同设置"
	} else if exists {
		if isMultiValued(item.ID) {
			return choiceMachine, "公共层里有不同的值，两层会叠加"
		}
		return choiceMachine, "和公共层不同，放机器层单独覆盖"
	}
	if belongsToMachine(item.ID) {
		return choiceMachine, ""
	}
	return choiceCommon, ""
}

// PreviewImport reads ~/.gitconfig and suggests a layer for every setting.
func (s *Service) PreviewImport(machine string) (*ImportPreview, error) {
	if machine != "" {
		var err error
		if machine, err = normalizeMachine(machine); err != nil {
			return nil, err
		}
	}
	d, err := s.collectImport(machine)
	if err != nil {
		return nil, err
	}
	res := &ImportPreview{Items: []ImportItem{}}
	for _, item := range d.settings {
		it := ImportItem{
			ID: item.ID, Section: item.Section, Subsection: item.Subsection, Key: item.Key, Values: item.Values,
			Files: append([]string{}, d.fileNames(item)...),
		}
		if reason := d.blocked[item.ID]; reason != "" {
			it.Blocked, it.Suggested = reason, choiceSkip
			// The value itself is not needed to explain the refusal, so it is not sent to the page.
			it.Values = []string{"（已隐藏）"}
		} else {
			it.Suggested, it.Reason = d.suggest(item)
		}
		res.Items = append(res.Items, it)
	}
	res.Warnings = d.warnings
	return res, nil
}

// Import stores the chosen settings of this computer, creating the machine layer when needed.
func (s *Service) Import(req ImportRequest) (*State, error) {
	machine := strings.TrimSpace(req.Machine)
	if machine != "" {
		var err error
		if machine, err = normalizeMachine(machine); err != nil {
			return nil, err
		}
	}
	d, err := s.collectImport(machine)
	if err != nil {
		return nil, err
	}
	common := newLayerEdit(d.common)
	edits := []*layerEdit{common}
	var own *layerEdit
	if machine != "" {
		l := d.machine
		if l == nil {
			if err := s.checkNameFree(d.store, machine, ""); err != nil {
				return nil, err
			}
			l = &Layer{Machine: machine, Content: emptyLayerContent(machine)}
		}
		own = newLayerEdit(l)
		edits = append(edits, own)
	}

	ops := make(map[*layerEdit][]gitcfg.ConfigOp)
	chosen := 0
	for _, item := range d.settings {
		var target *layerEdit
		switch req.Choices[item.ID] {
		case choiceCommon:
			target = common
		case choiceMachine:
			target = own
		case "", choiceSkip:
			continue
		default:
			return nil, fmt.Errorf("未知的导入位置: %q", req.Choices[item.ID])
		}
		if target == nil {
			return nil, errors.New("有设置要放进机器层，请先填写机器名称")
		}
		if reason := d.blocked[item.ID]; reason != "" {
			return nil, fmt.Errorf("%s %s，不能导入", item.ID, reason)
		}
		chosen++
		ops[target] = append(ops[target], item.op("replace_all"))
		for _, name := range d.fileNames(item) {
			target.files[name] = d.files[name]
		}
	}
	if chosen == 0 {
		return nil, errors.New("没有选择要导入的设置")
	}
	for target, list := range ops {
		if target.config, err = editConfig(target.config, list); err != nil {
			return nil, err
		}
	}
	if err := s.writeLayers(d.store, "从本机导入 Git 档案", edits...); err != nil {
		return nil, err
	}
	if machine != "" {
		if err := s.adoptLocal(d.store, machine); err != nil {
			return nil, err
		}
	}
	return s.State()
}
