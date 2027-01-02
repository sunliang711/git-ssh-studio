package sshcfg

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"git-ssh-studio/internal/paths"
	"git-ssh-studio/internal/safefs"
)

// Editor safely modifies layered SSH configuration files with diff preview and ssh -G verification.
type Editor struct {
	Paths  *paths.Paths
	SafeFS *safefs.Manager
	Reader *Reader
}

// UpsertHostRequest adds or updates a Host block inside a chosen layer file.
type UpsertHostRequest struct {
	OriginalAlias string       `json:"original_alias,omitempty"`
	OriginalFile  string       `json:"original_file,omitempty"`
	OriginalIndex *int         `json:"original_index,omitempty"` // HostEntry.Index; tells same-named blocks apart
	TargetFile    string       `json:"target_file"`              // e.g. ~/.ssh/config.local or shared.conf
	Aliases       []string     `json:"aliases"`
	Group         string       `json:"group,omitempty"`
	Options       []HostOption `json:"options"`
	DryRun        bool         `json:"dry_run"`
}

// DeleteHostRequest removes a Host block from a layer file.
type DeleteHostRequest struct {
	File   string `json:"file"`
	Alias  string `json:"alias"`
	Index  *int   `json:"index,omitempty"`
	DryRun bool   `json:"dry_run"`
}

// MoveHostRequest moves a Host block from one layer file to another.
type MoveHostRequest struct {
	FromFile string `json:"from_file"`
	ToFile   string `json:"to_file"`
	Alias    string `json:"alias"`
	Index    *int   `json:"index,omitempty"`
	Group    string `json:"group,omitempty"`
	DryRun   bool   `json:"dry_run"`
}

// EnableOrbStackRequest adds Include ~/.orbstack/ssh/config into ~/.ssh/config.local (or chosen local file).
type EnableOrbStackRequest struct {
	TargetFile string `json:"target_file,omitempty"`
	DryRun     bool   `json:"dry_run"`
}

// MigrateLegacyLocalRequest copies ~/.ssh/local contents into ~/.ssh/config.local cleanly.
type MigrateLegacyLocalRequest struct {
	TargetFile string `json:"target_file,omitempty"`
	DryRun     bool   `json:"dry_run"`
}

// UpsertHost adds or edits a Host block in the target layer file.
func (e *Editor) UpsertHost(req UpsertHostRequest) (*EditResult, error) {
	if len(req.Aliases) == 0 || strings.TrimSpace(req.Aliases[0]) == "" {
		return nil, errors.New("主机别名 (Host) 不能为空")
	}
	targetFile := e.resolveWritableTarget(req.TargetFile)
	if targetFile == "" {
		return nil, errors.New("目标配置文件不在允许的可写层级内")
	}

	cleanAliases := make([]string, 0, len(req.Aliases))
	for _, a := range req.Aliases {
		a = strings.TrimSpace(a)
		if a == "" || strings.ContainsAny(a, "\r\n") {
			return nil, fmt.Errorf("无效的 Host 别名: %q", a)
		}
		cleanAliases = append(cleanAliases, a)
	}

	doc, err := e.loadDoc(targetFile)
	if err != nil {
		return nil, err
	}

	if req.OriginalAlias == "" {
		if err := e.checkAliasesFree(doc, -1, cleanAliases, targetFile); err != nil {
			return nil, err
		}
		lines := renderBlockLines("host", cleanAliases, req.Options)
		doc = insertBlockIntoGroup(doc, parsedBlock{
			kind:       "host",
			headerLine: lines[0],
			aliases:    cleanAliases,
			group:      strings.TrimSpace(req.Group),
			rawLines:   lines,
			options:    req.Options,
		})
		chg, err := e.buildDocChange(targetFile, doc)
		if err != nil {
			return nil, err
		}
		return e.commit("新增 SSH 主机 "+cleanAliases[0], []safefs.FileChange{chg}, req.DryRun)
	}

	sourceFile := targetFile
	sourceDoc := doc
	if req.OriginalFile != "" {
		if sourceFile = e.resolveWritableTarget(req.OriginalFile); sourceFile == "" {
			return nil, errors.New("原配置文件不在可写层级内")
		}
	}
	sameFile := sourceFile == targetFile
	if !sameFile {
		if sourceDoc, err = e.loadDoc(sourceFile); err != nil {
			return nil, err
		}
	}
	idx, err := e.findBlock(sourceDoc, req.OriginalAlias, req.OriginalIndex, sourceFile)
	if err != nil {
		return nil, err
	}

	block := sourceDoc.blocks[idx]
	if block.kind == "host" {
		added, self := cleanAliases, -1
		if sameFile {
			self = idx
			added = slices.DeleteFunc(slices.Clone(cleanAliases), func(a string) bool { return blockHasAlias(block, a) })
		}
		if err := e.checkAliasesFree(doc, self, added, targetFile); err != nil {
			return nil, err
		}
	}
	rename, err := e.renameOf(block, sourceFile, idx, cleanAliases)
	if err != nil {
		return nil, err
	}
	block.rawLines = mergeBlockOptions(block.rawLines, req.Options)
	block.options = req.Options
	// A Match header is a condition, not a list of names, so only its options are editable here.
	if block.kind == "host" && !slices.Equal(block.aliases, cleanAliases) {
		block.aliases = cleanAliases
		block.headerLine = "Host " + strings.Join(cleanAliases, " ")
		block.rawLines[0] = block.headerLine
	}

	summary := "更新 SSH 主机 " + strings.TrimSpace(strings.TrimPrefix(block.headerLine, "Host "))
	group := strings.TrimSpace(req.Group)
	if sameFile && strings.EqualFold(group, block.group) {
		doc.blocks[idx] = block
		chg, err := e.buildDocChange(targetFile, doc)
		if err != nil {
			return nil, err
		}
		return e.commitRename(summary, []safefs.FileChange{chg}, rename, req.DryRun)
	}

	_, block.leadingComments = splitBanner(block.leadingComments)
	block.group = group
	sourceDoc = removeBlockAt(sourceDoc, idx)
	var changes []safefs.FileChange
	if sameFile {
		doc = sourceDoc
	} else {
		cOrig, err := e.buildDocChange(sourceFile, sourceDoc)
		if err != nil {
			return nil, err
		}
		changes = append(changes, cOrig)
	}
	cTarget, err := e.buildDocChange(targetFile, insertBlockIntoGroup(doc, block))
	if err != nil {
		return nil, err
	}
	return e.commitRename(summary, append(changes, cTarget), rename, req.DryRun)
}

// renameOf compares a host's names with its new ones. Names that another block also defines are left
// out: before the edit or after it, they may lead to a different computer.
func (e *Editor) renameOf(block parsedBlock, file string, idx int, names []string) (*HostRename, error) {
	if block.kind != "host" || slices.Equal(block.aliases, names) {
		return nil, nil
	}
	ov, err := e.Reader.Overview()
	if err != nil {
		return nil, err
	}
	elsewhere := func(name string) bool {
		return slices.ContainsFunc(ov.Hosts, func(h HostEntry) bool {
			return h.Kind == "host" && (h.File != file || h.Index != idx) && slices.Contains(h.Aliases, name)
		})
	}
	usable := func(name string) bool {
		_, err := ValidateAlias(name)
		return err == nil && !elsewhere(name)
	}
	r := &HostRename{}
	for _, name := range block.aliases {
		if !slices.Contains(names, name) && usable(name) {
			r.From = append(r.From, name)
		}
	}
	if i := slices.IndexFunc(names, usable); i >= 0 {
		r.To = names[i]
	}
	if len(r.From) == 0 || r.To == "" {
		return nil, nil
	}
	return r, nil
}

func (e *Editor) commitRename(summary string, changes []safefs.FileChange, rename *HostRename, dryRun bool) (*EditResult, error) {
	res, err := e.commit(summary, changes, dryRun)
	if err != nil {
		return nil, err
	}
	res.Renamed = rename
	return res, nil
}

func (e *Editor) loadDoc(file string) (parsedDoc, error) {
	content, err := readOrEmpty(file)
	if err != nil {
		return parsedDoc{}, err
	}
	return parseSSHConfig(content), nil
}

func (e *Editor) buildDocChange(file string, doc parsedDoc) (safefs.FileChange, error) {
	return e.SafeFS.BuildChange(file, e.Paths.CollapseHome(file), renderSSHDoc(doc), fileModeForSSH(file, e.Paths))
}

// findBlock locates the block to change. With an index, the block at that position must still carry
// the alias; otherwise the file changed since the caller read it.
func (e *Editor) findBlock(doc parsedDoc, alias string, index *int, file string) (int, error) {
	if index != nil {
		if *index >= 0 && *index < len(doc.blocks) && blockHasAlias(doc.blocks[*index], alias) {
			return *index, nil
		}
		return -1, fmt.Errorf("%s 已经被改过，请刷新页面后重试", e.Paths.CollapseHome(file))
	}
	idx := slices.IndexFunc(doc.blocks, func(b parsedBlock) bool { return blockHasAlias(b, alias) })
	if idx < 0 {
		return -1, fmt.Errorf("未在 %s 中找到主机 %s", e.Paths.CollapseHome(file), alias)
	}
	return idx, nil
}

// checkAliasesFree rejects names already used by another Host block in the same file, because only
// the first of two same-named blocks would take full effect. self is the block being edited, or -1.
func (e *Editor) checkAliasesFree(doc parsedDoc, self int, aliases []string, file string) error {
	for i, b := range doc.blocks {
		if i == self || b.kind != "host" {
			continue
		}
		for _, a := range aliases {
			if blockHasAlias(b, a) {
				return fmt.Errorf("%s 里已经有叫 %s 的主机", e.Paths.CollapseHome(file), a)
			}
		}
	}
	return nil
}

// DeleteHost deletes a Host block from a target layer file.
func (e *Editor) DeleteHost(req DeleteHostRequest) (*EditResult, error) {
	targetFile := e.resolveWritableTarget(req.File)
	if targetFile == "" {
		return nil, errors.New("目标配置文件不在可写层级内")
	}
	doc, err := e.loadDoc(targetFile)
	if err != nil {
		return nil, err
	}
	idx, err := e.findBlock(doc, req.Alias, req.Index, targetFile)
	if err != nil {
		return nil, err
	}
	chg, err := e.buildDocChange(targetFile, removeBlockAt(doc, idx))
	if err != nil {
		return nil, err
	}
	return e.commit("删除 SSH 主机 "+req.Alias, []safefs.FileChange{chg}, req.DryRun)
}

// MoveHost moves a Host block cleanly between two SSH config layers (e.g. local <-> shared).
func (e *Editor) MoveHost(req MoveHostRequest) (*EditResult, error) {
	fromFile := e.resolveWritableTarget(req.FromFile)
	toFile := e.resolveWritableTarget(req.ToFile)
	if fromFile == "" || toFile == "" {
		return nil, errors.New("源或目标配置文件不在可写层级内")
	}
	if fromFile == toFile {
		return nil, errors.New("源文件和目标文件相同")
	}
	fromDoc, err := e.loadDoc(fromFile)
	if err != nil {
		return nil, err
	}
	idx, err := e.findBlock(fromDoc, req.Alias, req.Index, fromFile)
	if err != nil {
		return nil, err
	}
	toDoc, err := e.loadDoc(toFile)
	if err != nil {
		return nil, err
	}
	moved := fromDoc.blocks[idx]
	if moved.kind == "host" {
		if err := e.checkAliasesFree(toDoc, -1, moved.aliases, toFile); err != nil {
			return nil, err
		}
	}
	_, moved.leadingComments = splitBanner(moved.leadingComments)
	if req.Group != "" {
		moved.group = req.Group
	}

	cFrom, err := e.buildDocChange(fromFile, removeBlockAt(fromDoc, idx))
	if err != nil {
		return nil, err
	}
	cTo, err := e.buildDocChange(toFile, insertBlockIntoGroup(toDoc, moved))
	if err != nil {
		return nil, err
	}
	return e.commit("迁移 SSH 主机 "+req.Alias, []safefs.FileChange{cFrom, cTo}, req.DryRun)
}

// EnableOrbStack adds `Include ~/.orbstack/ssh/config` to the local SSH config file.
func (e *Editor) EnableOrbStack(req EnableOrbStackRequest) (*EditResult, error) {
	target := e.resolveWritableTarget(req.TargetFile)
	if target == "" {
		target = e.Paths.DefaultLocalSSHConfig
	}
	orig, err := readOrEmpty(target)
	if err != nil {
		return nil, err
	}
	incLine := "Include ~/.orbstack/ssh/config"
	if strings.Contains(orig, "~/.orbstack/ssh/config") || strings.Contains(orig, e.Paths.OrbStackSSHConfig) {
		return &EditResult{DryRun: req.DryRun, HasDiff: false}, nil
	}
	// Include directives in OpenSSH must appear before any Host blocks in that file.
	updated := incLine + "\n"
	if strings.TrimSpace(orig) != "" {
		updated += "\n" + strings.TrimLeft(orig, "\n")
	}
	chg, err := e.SafeFS.BuildChange(target, e.Paths.CollapseHome(target), updated, fileModeForSSH(target, e.Paths))
	if err != nil {
		return nil, err
	}
	return e.commit("接入 OrbStack SSH 配置", []safefs.FileChange{chg}, req.DryRun)
}

// MigrateLegacyLocal copies directives from ~/.ssh/local into ~/.ssh/config.local cleanly.
func (e *Editor) MigrateLegacyLocal(req MigrateLegacyLocalRequest) (*EditResult, error) {
	legacyRaw, err := os.ReadFile(e.Paths.LegacySSHLocal)
	if err != nil {
		return nil, fmt.Errorf("读取 %s 失败: %w", e.Paths.LegacySSHLocal, err)
	}
	target := e.resolveWritableTarget(req.TargetFile)
	if target == "" {
		target = e.Paths.DefaultLocalSSHConfig
	}
	orig, err := readOrEmpty(target)
	if err != nil {
		return nil, err
	}
	legacyText := strings.TrimSpace(string(legacyRaw))
	var updated string
	if strings.TrimSpace(orig) == "" {
		updated = "# Migrated from ~/.ssh/local\n" + legacyText + "\n"
	} else if strings.Contains(orig, legacyText) {
		updated = orig
	} else {
		updated = strings.TrimRight(orig, "\n") + "\n\n# Migrated from ~/.ssh/local\n" + legacyText + "\n"
	}
	chg, err := e.SafeFS.BuildChange(target, e.Paths.CollapseHome(target), updated, fileModeForSSH(target, e.Paths))
	if err != nil {
		return nil, err
	}
	return e.commit("迁移 ~/.ssh/local 到 "+e.Paths.CollapseHome(target), []safefs.FileChange{chg}, req.DryRun)
}

func (e *Editor) commit(summary string, changes []safefs.FileChange, dryRun bool) (*EditResult, error) {
	hasDiff := false
	for _, c := range changes {
		if c.Diff != "" {
			hasDiff = true
			break
		}
	}
	res := &EditResult{
		DryRun:  dryRun,
		HasDiff: hasDiff,
		Changes: changes,
	}
	if dryRun || !hasDiff {
		return res, nil
	}
	rec, err := e.SafeFS.ApplyChanges(summary, changes, e.verifySSHConfig)
	if err != nil {
		return nil, err
	}
	if rec != nil {
		res.BackupID = rec.ID
	}
	return res, nil
}

func (e *Editor) verifySSHConfig() error {
	if _, err := os.Stat(e.Paths.SSHConfig); err != nil {
		return nil
	}
	cmd := sshCmdWithConfig(e.Paths.HomeDir, e.Paths.SSHConfig, "-G", "localhost")
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("ssh -G 语法校验失败: %s", strings.TrimSpace(string(out)))
	}
	return nil
}

func (e *Editor) resolveWritableTarget(raw string) string {
	if strings.TrimSpace(raw) == "" {
		return e.Paths.DefaultLocalSSHConfig
	}
	abs := filepath.Clean(e.Paths.ExpandHome(raw))
	if slices.Contains(writableFiles(e.Paths, e.Paths.ReadSSHIncludes()), abs) {
		return abs
	}
	return ""
}

// writableFiles lists the layer files this app may edit. Files pulled in by a nested Include and
// the config generated by OrbStack are read-only.
func writableFiles(p *paths.Paths, includes []paths.SSHIncludeEntry) []string {
	files := []string{filepath.Clean(p.DefaultLocalSSHConfig)}
	add := func(path string) {
		if path != "" && path != p.OrbStackSSHConfig {
			files = append(files, filepath.Clean(path))
		}
	}
	add(p.InitLocalSSHConfig)
	add(p.InitSharedSSHConfig)
	for _, inc := range includes {
		add(inc.Path)
	}
	return files
}

// insertBlockIntoGroup places a block at the end of its group. OpenSSH keeps the first value it
// finds, so the block always goes above a trailing "Host *", whose defaults would otherwise win.
func insertBlockIntoGroup(doc parsedDoc, block parsedBlock) parsedDoc {
	limit := len(doc.blocks)
	for limit > 0 && isCatchAll(doc.blocks[limit-1]) {
		limit--
	}
	at := -1
	if block.group == "" {
		// A banner covers everything below it, so ungrouped hosts must stay above the first one.
		at = slices.IndexFunc(doc.blocks, func(b parsedBlock) bool { return b.group != "" })
		if at < 0 {
			at = limit
		}
	} else {
		for i, b := range doc.blocks {
			if strings.EqualFold(b.group, block.group) {
				at = i + 1
			}
		}
		if at < 0 {
			at = limit
			block.leadingComments = append([]string{
				"##################################################",
				"# " + block.group,
			}, block.leadingComments...)
		}
	}
	doc.blocks = slices.Insert(slices.Clone(doc.blocks), min(at, limit), block)
	return doc
}

func isCatchAll(b parsedBlock) bool {
	return len(b.aliases) == 1 && (b.aliases[0] == "*" || b.kind == "match" && strings.EqualFold(b.aliases[0], "all"))
}

// removeBlockAt drops a block, handing its group banner to the next host of the same group.
func removeBlockAt(doc parsedDoc, idx int) parsedDoc {
	b := doc.blocks[idx]
	doc.blocks = slices.Delete(slices.Clone(doc.blocks), idx, idx+1)
	banner, _ := splitBanner(b.leadingComments)
	if len(banner) == 0 || idx >= len(doc.blocks) {
		return doc
	}
	next := &doc.blocks[idx]
	if b.group != "" && strings.EqualFold(next.group, b.group) && !hasSectionDivider(next.leadingComments) {
		_, own := splitBanner(next.leadingComments)
		next.leadingComments = append(slices.Clone(banner), own...)
	}
	return doc
}

func blockHasAlias(b parsedBlock, alias string) bool {
	for _, a := range b.aliases {
		if a == alias {
			return true
		}
	}
	return false
}

func fileModeForSSH(path string, p *paths.Paths) fs.FileMode {
	if strings.HasPrefix(filepath.Clean(path), filepath.Clean(p.SSHDir)+string(filepath.Separator)) {
		return 0o600
	}
	return 0o644
}

func readOrEmpty(path string) (string, error) {
	raw, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	return string(raw), nil
}
