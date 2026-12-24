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
	TargetFile    string       `json:"target_file"` // e.g. ~/.ssh/config.local or shared.conf
	Aliases       []string     `json:"aliases"`
	Group         string       `json:"group,omitempty"`
	Options       []HostOption `json:"options"`
	DryRun        bool         `json:"dry_run"`
}

// DeleteHostRequest removes a Host block from a layer file.
type DeleteHostRequest struct {
	File   string `json:"file"`
	Alias  string `json:"alias"`
	DryRun bool   `json:"dry_run"`
}

// MoveHostRequest moves a Host block from one layer file to another.
type MoveHostRequest struct {
	FromFile string `json:"from_file"`
	ToFile   string `json:"to_file"`
	Alias    string `json:"alias"`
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

	// If moving across files at edit time, delegate cleanly to remove+insert.
	var changes []safefs.FileChange
	if req.OriginalFile != "" && req.OriginalAlias != "" && filepath.Clean(e.Paths.ExpandHome(req.OriginalFile)) != targetFile {
		origFile := e.resolveWritableTarget(req.OriginalFile)
		if origFile == "" {
			return nil, errors.New("原配置文件不在可写层级内")
		}
		origContent, err := readOrEmpty(origFile)
		if err != nil {
			return nil, err
		}
		docOrig := parseSSHConfig(origContent)
		docOrig, _ = removeBlockByAlias(docOrig, req.OriginalAlias)
		cOrig, err := e.SafeFS.BuildChange(origFile, e.Paths.CollapseHome(origFile), renderSSHDoc(docOrig), fileModeForSSH(origFile, e.Paths))
		if err != nil {
			return nil, err
		}
		changes = append(changes, cOrig)
	}

	targetOrig, err := readOrEmpty(targetFile)
	if err != nil {
		return nil, err
	}
	doc := parseSSHConfig(targetOrig)
	newLines := renderBlockLines("host", cleanAliases, req.Options)
	newBlock := parsedBlock{
		kind:       "host",
		headerLine: newLines[0],
		aliases:    cleanAliases,
		group:      strings.TrimSpace(req.Group),
		rawLines:   newLines,
		options:    req.Options,
	}

	matchAlias := req.OriginalAlias
	if matchAlias == "" || (req.OriginalFile != "" && filepath.Clean(e.Paths.ExpandHome(req.OriginalFile)) != targetFile) {
		matchAlias = cleanAliases[0]
	}

	replaced := false
	for i := range doc.blocks {
		if blockHasAlias(doc.blocks[i], matchAlias) {
			newBlock.leadingComments = doc.blocks[i].leadingComments
			if newBlock.group == "" {
				newBlock.group = doc.blocks[i].group
			}
			doc.blocks[i] = newBlock
			replaced = true
			break
		}
	}
	if !replaced {
		doc = insertBlockIntoGroup(doc, newBlock)
	}

	cTarget, err := e.SafeFS.BuildChange(targetFile, e.Paths.CollapseHome(targetFile), renderSSHDoc(doc), fileModeForSSH(targetFile, e.Paths))
	if err != nil {
		return nil, err
	}
	changes = append(changes, cTarget)

	return e.commit("更新 SSH 主机 "+cleanAliases[0], changes, req.DryRun)
}

// DeleteHost deletes a Host block from a target layer file.
func (e *Editor) DeleteHost(req DeleteHostRequest) (*EditResult, error) {
	targetFile := e.resolveWritableTarget(req.File)
	if targetFile == "" {
		return nil, errors.New("目标配置文件不在可写层级内")
	}
	orig, err := readOrEmpty(targetFile)
	if err != nil {
		return nil, err
	}
	doc := parseSSHConfig(orig)
	doc, removed := removeBlockByAlias(doc, req.Alias)
	if !removed {
		return nil, fmt.Errorf("未在 %s 中找到主机 %s", e.Paths.CollapseHome(targetFile), req.Alias)
	}
	chg, err := e.SafeFS.BuildChange(targetFile, e.Paths.CollapseHome(targetFile), renderSSHDoc(doc), fileModeForSSH(targetFile, e.Paths))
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
	fromOrig, err := readOrEmpty(fromFile)
	if err != nil {
		return nil, err
	}
	fromDoc := parseSSHConfig(fromOrig)
	var movedBlock parsedBlock
	found := false
	for _, b := range fromDoc.blocks {
		if blockHasAlias(b, req.Alias) {
			movedBlock = b
			found = true
			break
		}
	}
	if !found {
		return nil, fmt.Errorf("未在 %s 中找到主机 %s", e.Paths.CollapseHome(fromFile), req.Alias)
	}
	fromDoc, _ = removeBlockByAlias(fromDoc, req.Alias)

	toOrig, err := readOrEmpty(toFile)
	if err != nil {
		return nil, err
	}
	toDoc := parseSSHConfig(toOrig)
	movedBlock.leadingComments = nil
	if req.Group != "" {
		movedBlock.group = req.Group
	}
	toDoc = insertBlockIntoGroup(toDoc, movedBlock)

	cFrom, err := e.SafeFS.BuildChange(fromFile, e.Paths.CollapseHome(fromFile), renderSSHDoc(fromDoc), fileModeForSSH(fromFile, e.Paths))
	if err != nil {
		return nil, err
	}
	cTo, err := e.SafeFS.BuildChange(toFile, e.Paths.CollapseHome(toFile), renderSSHDoc(toDoc), fileModeForSSH(toFile, e.Paths))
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
	allowed := []string{
		filepath.Clean(e.Paths.DefaultLocalSSHConfig),
	}
	if e.Paths.InitLocalSSHConfig != "" {
		allowed = append(allowed, filepath.Clean(e.Paths.InitLocalSSHConfig))
	}
	if e.Paths.InitSharedSSHConfig != "" {
		allowed = append(allowed, filepath.Clean(e.Paths.InitSharedSSHConfig))
	}
	for _, inc := range e.Paths.ReadSSHIncludes() {
		allowed = append(allowed, filepath.Clean(inc.Path))
	}
	if slices.Contains(allowed, abs) {
		return abs
	}
	return ""
}

func insertBlockIntoGroup(doc parsedDoc, block parsedBlock) parsedDoc {
	if block.group == "" {
		doc.blocks = append(doc.blocks, block)
		return doc
	}
	lastInGroup := -1
	for i, b := range doc.blocks {
		if strings.EqualFold(b.group, block.group) {
			lastInGroup = i
		}
	}
	if lastInGroup >= 0 {
		insertAt := lastInGroup + 1
		out := make([]parsedBlock, 0, len(doc.blocks)+1)
		out = append(out, doc.blocks[:insertAt]...)
		out = append(out, block)
		out = append(out, doc.blocks[insertAt:]...)
		doc.blocks = out
		return doc
	}
	// New group banner.
	block.leadingComments = []string{
		"##################################################",
		"# " + block.group,
	}
	doc.blocks = append(doc.blocks, block)
	return doc
}

func removeBlockByAlias(doc parsedDoc, alias string) (parsedDoc, bool) {
	removed := false
	out := make([]parsedBlock, 0, len(doc.blocks))
	for i := 0; i < len(doc.blocks); i++ {
		b := doc.blocks[i]
		if !removed && blockHasAlias(b, alias) {
			removed = true
			if hasSectionDivider(b.leadingComments) && i+1 < len(doc.blocks) &&
				b.group != "" && strings.EqualFold(doc.blocks[i+1].group, b.group) &&
				!hasSectionDivider(doc.blocks[i+1].leadingComments) {
				doc.blocks[i+1].leadingComments = b.leadingComments
			}
			continue
		}
		out = append(out, b)
	}
	doc.blocks = out
	return doc, removed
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
