package gitcfg

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"git-ssh-studio/internal/paths"
	"git-ssh-studio/internal/safefs"
)

// Editor builds lossless Git config edits, previews diffs, and applies them safely.
type Editor struct {
	Paths  *paths.Paths
	SafeFS *safefs.Manager
	Reader *Reader
}

// GlobalUpdateRequest edits top-level [user], [core], [pull], [push], and [commit] values.
type GlobalUpdateRequest struct {
	Name        string `json:"name"`
	Email       string `json:"email"`
	Editor      string `json:"editor"`
	PullRebase  string `json:"pull_rebase"`
	PushDefault string `json:"push_default"`
	CommitSign  bool   `json:"commit_sign"`
	DryRun      bool   `json:"dry_run"`
}

// SwitchSigningRequest toggles commit/tag signing between 1Password, local SSH, GPG, and disabled modes.
type SwitchSigningRequest struct {
	TargetFile         string `json:"target_file,omitempty"`
	Mode               string `json:"mode"` // "1password", "local", "gpg", "disabled"
	SigningKey         string `json:"signing_key"`
	SSHProgram         string `json:"ssh_program,omitempty"`
	GPGProgram         string `json:"gpg_program,omitempty"`
	TagGpgSign         *bool  `json:"tag_gpg_sign,omitempty"`
	AllowedSignersFile string `json:"allowed_signers_file,omitempty"`
	SyncAllowedSigners bool   `json:"sync_allowed_signers"`
	DryRun             bool   `json:"dry_run"`
}

// IncludeIfRequest creates or updates an [includeIf] rule and its target file.
type IncludeIfRequest struct {
	OriginalCondition  string `json:"original_condition,omitempty"`
	OriginalSourceFile string `json:"original_source_file,omitempty"`
	Condition          string `json:"condition"`
	RawPath            string `json:"raw_path"`
	SourceFile         string `json:"source_file,omitempty"`
	Name               string `json:"name,omitempty"`
	Email              string `json:"email,omitempty"`
	SigningKey         string `json:"signing_key,omitempty"`
	DryRun             bool   `json:"dry_run"`
}

// AllowedSignersRequest replaces the managed entries of allowed_signers.
type AllowedSignersRequest struct {
	FilePath string          `json:"file_path,omitempty"`
	Entries  []AllowedSigner `json:"entries"`
	DryRun   bool            `json:"dry_run"`
}

// CredentialHelpersRequest updates global credential.helper lines in ~/.gitconfig.
type CredentialHelpersRequest struct {
	Helpers []string `json:"helpers"`
	DryRun  bool     `json:"dry_run"`
}

// UpdateGlobal updates global user/core/commit settings in ~/.gitconfig.
func (e *Editor) UpdateGlobal(req GlobalUpdateRequest) (*EditPreviewResponse, error) {
	if strings.TrimSpace(req.Name) == "" || strings.TrimSpace(req.Email) == "" {
		return nil, errors.New("user.name 和 user.email 不能为空")
	}
	orig, err := readOrEmpty(e.Paths.GitConfig)
	if err != nil {
		return nil, err
	}
	updated := upsertIniKey(orig, "user", "name", strings.TrimSpace(req.Name))
	updated = upsertIniKey(updated, "user", "email", strings.TrimSpace(req.Email))
	if req.Editor != "" {
		updated = upsertIniKey(updated, "core", "editor", strings.TrimSpace(req.Editor))
	}
	if req.PullRebase != "" {
		updated = upsertIniKey(updated, "pull", "rebase", strings.TrimSpace(req.PullRebase))
	}
	if req.PushDefault != "" {
		updated = upsertIniKey(updated, "push", "default", strings.TrimSpace(req.PushDefault))
	}
	signVal := "false"
	if req.CommitSign {
		signVal = "true"
	}
	updated = upsertIniKey(updated, "commit", "gpgsign", signVal)

	chg, err := e.SafeFS.BuildChange(e.Paths.GitConfig, e.Paths.CollapseHome(e.Paths.GitConfig), updated, 0o600)
	if err != nil {
		return nil, err
	}
	return e.commitChanges("更新 Git 全局配置", []safefs.FileChange{chg}, req.DryRun, e.verifyGitConfig(e.Paths.GitConfig))
}

// SwitchSigning switches commit/tag signing between 1Password, local SSH key, GPG, and disabled.
func (e *Editor) SwitchSigning(req SwitchSigningRequest) (*EditPreviewResponse, error) {
	w := e.newWorkset()
	if err := w.switchSigning(req, nil); err != nil {
		return nil, err
	}
	return w.commit("切换 Git 提交签名模式为 "+req.Mode, req.DryRun)
}

func (w *workset) switchSigning(req SwitchSigningRequest, extraEmails []string) error {
	e := w.editor
	target, _, err := w.openGitConfig(req.TargetFile)
	if err != nil {
		return err
	}
	orig := target.content

	var updated string
	switch req.Mode {
	case "1password":
		key := strings.TrimSpace(req.SigningKey)
		if key == "" {
			return errors.New("1Password 模式需要提供 SSH 公钥 (signingkey)")
		}
		prog := strings.TrimSpace(req.SSHProgram)
		if prog == "" {
			prog = e.Paths.OnePasswordSignBin
		}
		updated = upsertIniKey(orig, "commit", "gpgsign", "true")
		updated = upsertIniKey(updated, "gpg", "format", "ssh")
		updated = upsertIniKey(updated, "user", "signingkey", key)
		updated = upsertIniKey(updated, `gpg "ssh"`, "program", prog)
	case "local":
		key := strings.TrimSpace(req.SigningKey)
		if key == "" {
			key = "~/.ssh/id_ed25519"
		}
		updated = upsertIniKey(orig, "commit", "gpgsign", "true")
		updated = upsertIniKey(updated, "gpg", "format", "ssh")
		updated = upsertIniKey(updated, "user", "signingkey", key)
		updated = commentOrDeleteIniKey(updated, `gpg "ssh"`, "program", true)
	case "gpg":
		updated = upsertIniKey(orig, "commit", "gpgsign", "true")
		updated = deleteIniKeyPruningEmpty(updated, "gpg", "format")
		if key := strings.TrimSpace(req.SigningKey); key != "" {
			updated = upsertIniKey(updated, "user", "signingkey", key)
		}
		if prog := strings.TrimSpace(req.GPGProgram); prog != "" {
			updated = upsertIniKey(updated, "gpg", "program", prog)
		}
	case "disabled":
		updated = upsertIniKey(orig, "commit", "gpgsign", "false")
	default:
		return fmt.Errorf("不支持的签名模式: %q", req.Mode)
	}

	if req.TagGpgSign != nil {
		tagVal := "false"
		if *req.TagGpgSign {
			tagVal = "true"
		}
		updated = upsertIniKey(updated, "tag", "gpgsign", tagVal)
	}

	allowedFile := strings.TrimSpace(req.AllowedSignersFile)
	if allowedFile != "" {
		updated = upsertIniKey(updated, `gpg "ssh"`, "allowedSignersFile", allowedFile)
	} else {
		ov, _ := e.Reader.Overview()
		if ov != nil && ov.Signing.AllowedSignersFile != "" {
			allowedFile = ov.Signing.AllowedSignersFile
		} else {
			allowedFile = e.Paths.GitAllowedSigners
		}
	}

	target.content = updated

	if req.SyncAllowedSigners && (req.Mode == "1password" || req.Mode == "local") {
		// An unreadable public key only skips the sync; switching the signing mode still goes ahead.
		pubLine, err := e.resolvePublicKeyLine(req.Mode, req.SigningKey)
		if err != nil || pubLine == "" {
			return nil
		}
		synced, err := e.syncAllowedSignersContent(pubLine, extraEmails)
		if err != nil {
			return nil
		}
		signers, err := w.open(e.Paths.ExpandHome(allowedFile), 0o644, false)
		if err != nil {
			return err
		}
		signers.content = synced
	}
	return nil
}

// UpsertIncludeIf adds or updates an [includeIf] block and its target profile file.
func (e *Editor) UpsertIncludeIf(req IncludeIfRequest) (*EditPreviewResponse, error) {
	w := e.newWorkset()
	if err := w.upsertIncludeIf(req); err != nil {
		return nil, err
	}
	return w.commit("更新 Git includeIf 规则: "+strings.TrimSpace(req.Condition), req.DryRun)
}

func (w *workset) upsertIncludeIf(req IncludeIfRequest) error {
	cond := strings.TrimSpace(req.Condition)
	rawPath := strings.TrimSpace(req.RawPath)
	if cond == "" || rawPath == "" {
		return errors.New("条件 (condition) 和目标路径 (path) 不能为空")
	}

	sourceCfg, sourcePath, err := w.openGitConfig(req.SourceFile)
	if err != nil {
		return err
	}

	movedSource := false
	if req.OriginalCondition != "" && strings.TrimSpace(req.OriginalSourceFile) != "" {
		origPath, _, pathErr := w.editor.resolveWritableGitConfigWithOpts(req.OriginalSourceFile, w.allowExternal)
		if pathErr != nil {
			return pathErr
		}
		if origPath != sourcePath {
			movedSource = true
			origCfg, _, openErr := w.openGitConfig(origPath)
			if openErr != nil {
				return openErr
			}
			origCfg.content = removeIniSection(origCfg.content, fmt.Sprintf(`includeIf "%s"`, req.OriginalCondition))
		}
	}

	updatedSource := sourceCfg.content
	newSection := fmt.Sprintf(`includeIf "%s"`, cond)
	if !movedSource && req.OriginalCondition != "" && req.OriginalCondition != cond {
		oldSection := fmt.Sprintf(`includeIf "%s"`, req.OriginalCondition)
		if hasIniSection(updatedSource, newSection) {
			updatedSource = removeIniSection(updatedSource, oldSection)
		} else {
			updatedSource = renameIniSection(updatedSource, oldSection, newSection)
		}
	}
	sourceCfg.content = upsertIniKey(updatedSource, newSection, "path", formatGitConfigValue(rawPath))

	targetRaw := rawPath
	expanded := w.editor.Paths.ExpandHome(rawPath)
	if !filepath.IsAbs(expanded) {
		targetRaw = filepath.Join(filepath.Dir(sourcePath), expanded)
	}
	// Opening the target also creates it on commit when it does not exist yet.
	target, _, err := w.openGitConfig(targetRaw)
	if err != nil {
		return err
	}
	updatedTarget := target.content
	if name := strings.TrimSpace(req.Name); name != "" {
		updatedTarget = upsertIniKey(updatedTarget, "user", "name", name)
	}
	if email := strings.TrimSpace(req.Email); email != "" {
		updatedTarget = upsertIniKey(updatedTarget, "user", "email", email)
	}
	if key := strings.TrimSpace(req.SigningKey); key != "" {
		updatedTarget = upsertIniKey(updatedTarget, "user", "signingkey", key)
	} else if req.OriginalCondition != "" && (req.Name != "" || req.Email != "") {
		updatedTarget = commentOrDeleteIniKey(updatedTarget, "user", "signingkey", false)
	}
	target.content = updatedTarget
	return nil
}

// DeleteIncludeIf removes an [includeIf] section from ~/.gitconfig without deleting external target files.
func (e *Editor) DeleteIncludeIf(condition string, dryRun bool) (*EditPreviewResponse, error) {
	w := e.newWorkset()
	if err := w.deleteIncludeIfFrom("", condition); err != nil {
		return nil, err
	}
	return w.commit("删除 Git includeIf 规则: "+strings.TrimSpace(condition), dryRun)
}

func (w *workset) deleteIncludeIfFrom(sourceFile, condition string) error {
	condition = strings.TrimSpace(condition)
	if condition == "" {
		return errors.New("condition 不能为空")
	}
	srcCfg, _, err := w.openGitConfig(sourceFile)
	if err != nil {
		return err
	}
	srcCfg.content = removeIniSection(srcCfg.content, fmt.Sprintf(`includeIf "%s"`, condition))
	return nil
}

// UpdateAllowedSigners overwrites allowed_signers cleanly from structured entries.
func (e *Editor) UpdateAllowedSigners(req AllowedSignersRequest) (*EditPreviewResponse, error) {
	w := e.newWorkset()
	if err := w.updateAllowedSigners(req); err != nil {
		return nil, err
	}
	return w.commit("更新 Git allowed_signers", req.DryRun)
}

func (w *workset) updateAllowedSigners(req AllowedSignersRequest) error {
	e := w.editor
	ov, err := e.Reader.Overview()
	if err != nil {
		return err
	}
	target := strings.TrimSpace(req.FilePath)
	if target != "" {
		target = filepath.Clean(e.Paths.ExpandHome(target))
		if e.Paths.IsSensitivePath(target) {
			return fmt.Errorf("禁止修改敏感路径: %s", e.Paths.CollapseHome(target))
		}
		relHome, err := filepath.Rel(e.Paths.HomeDir, target)
		if err != nil || relHome == ".." || strings.HasPrefix(relHome, ".."+string(filepath.Separator)) {
			return fmt.Errorf("allowed_signers 路径必须在用户主目录下: %s", target)
		}
	} else {
		target = ov.Signing.AllowedSignersFile
		if target == "" {
			target = e.Paths.GitAllowedSigners
		}
	}
	var sb strings.Builder
	for _, entry := range req.Entries {
		p := strings.TrimSpace(entry.Principal)
		kt := strings.TrimSpace(entry.KeyType)
		pk := strings.TrimSpace(entry.PublicKey)
		if p == "" || kt == "" || pk == "" {
			return errors.New("allowed_signers 每条记录都必须包含邮箱、密钥类型与公钥")
		}
		sb.WriteString(p)
		sb.WriteByte(' ')
		sb.WriteString(kt)
		sb.WriteByte(' ')
		sb.WriteString(pk)
		if c := strings.TrimSpace(entry.Comment); c != "" {
			sb.WriteByte(' ')
			sb.WriteString(c)
		}
		sb.WriteByte('\n')
	}
	signers, err := w.open(target, 0o644, false)
	if err != nil {
		return err
	}
	signers.content = sb.String()
	return nil
}

// SetCredentialHelpers replaces global credential.helper lines in ~/.gitconfig.
func (e *Editor) SetCredentialHelpers(req CredentialHelpersRequest) (*EditPreviewResponse, error) {
	orig, err := readOrEmpty(e.Paths.GitConfig)
	if err != nil {
		return nil, err
	}
	updated := replaceCredentialHelpers(orig, req.Helpers)
	chg, err := e.SafeFS.BuildChange(e.Paths.GitConfig, e.Paths.CollapseHome(e.Paths.GitConfig), updated, 0o600)
	if err != nil {
		return nil, err
	}
	return e.commitChanges("整理 Git credential.helper 配置", []safefs.FileChange{chg}, req.DryRun, e.verifyGitConfig(e.Paths.GitConfig))
}

func (e *Editor) commitChanges(summary string, changes []safefs.FileChange, dryRun bool, verifyFn func() error) (*EditPreviewResponse, error) {
	hasDiff := false
	for _, c := range changes {
		if c.Diff != "" {
			hasDiff = true
			break
		}
	}
	resp := &EditPreviewResponse{
		DryRun:  dryRun,
		HasDiff: hasDiff,
		Changes: changes,
	}
	if dryRun || !hasDiff {
		return resp, nil
	}
	rec, err := e.SafeFS.ApplyChanges(summary, changes, verifyFn)
	if err != nil {
		return nil, err
	}
	if rec != nil {
		resp.BackupID = rec.ID
	}
	return resp, nil
}

func (e *Editor) verifyGitConfig(path string) func() error {
	return func() error {
		cmd := exec.Command("git", "config", "--file", path, "--list")
		if out, err := cmd.CombinedOutput(); err != nil {
			return fmt.Errorf("git config 校验失败 (%s): %s", path, strings.TrimSpace(string(out)))
		}
		return nil
	}
}

func (e *Editor) resolvePublicKeyLine(mode, signingKey string) (string, error) {
	if mode == "1password" || strings.HasPrefix(strings.TrimSpace(signingKey), "ssh-") {
		return strings.TrimSpace(signingKey), nil
	}
	expanded := e.Paths.ExpandHome(signingKey)
	if expanded == "" {
		expanded = e.Paths.DefaultLocalSSHKeyPub
	}
	if !strings.HasSuffix(expanded, ".pub") {
		expanded += ".pub"
	}
	raw, err := os.ReadFile(expanded)
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(string(raw)), nil
}

func (e *Editor) syncAllowedSignersContent(pubLine string, extraEmails []string) (string, error) {
	fields := strings.Fields(pubLine)
	if len(fields) < 2 {
		return "", errors.New("invalid public key format")
	}
	keyType, pubKey := fields[0], fields[1]
	ov, err := e.Reader.Overview()
	if err != nil {
		return "", err
	}
	principals := make([]string, 0, 4)
	seen := make(map[string]bool)
	addPrincipal := func(email string) {
		email = strings.TrimSpace(email)
		if email != "" && !seen[email] {
			seen[email] = true
			principals = append(principals, email)
		}
	}
	addPrincipal(ov.GlobalUser.Email)
	for _, r := range ov.IncludeIfRules {
		addPrincipal(r.Identity.Email)
	}
	for _, email := range extraEmails {
		addPrincipal(email)
	}
	for _, existing := range ov.AllowedSigners {
		addPrincipal(existing.Principal)
	}

	var sb strings.Builder
	for _, p := range principals {
		sb.WriteString(p)
		sb.WriteByte(' ')
		sb.WriteString(keyType)
		sb.WriteByte(' ')
		sb.WriteString(pubKey)
		sb.WriteByte('\n')
	}
	return sb.String(), nil
}

// Lossless INI editing helpers for gitconfig files.

func normalizeSectionName(headerLine string) string {
	trimmed := strings.TrimSpace(headerLine)
	if !strings.HasPrefix(trimmed, "[") || !strings.HasSuffix(trimmed, "]") {
		return ""
	}
	return strings.TrimSpace(trimmed[1 : len(trimmed)-1])
}

func sectionsMatch(a, b string) bool {
	// Git section names are case-insensitive, subsection names inside quotes are case-sensitive.
	secA, subA, hasSubA := splitIniSection(a)
	secB, subB, hasSubB := splitIniSection(b)
	if hasSubA != hasSubB {
		return false
	}
	if !strings.EqualFold(secA, secB) {
		return false
	}
	return subA == subB
}

func splitIniSection(s string) (sec, sub string, hasSub bool) {
	idx := strings.IndexAny(s, " \t")
	if idx < 0 {
		return strings.TrimSpace(s), "", false
	}
	sec = strings.TrimSpace(s[:idx])
	sub = strings.TrimSpace(s[idx+1:])
	sub = strings.Trim(sub, `"`)
	return sec, sub, true
}

// newKeyLimit returns the line index that new keys of section must stay above. Git lets later lines
// win, so a default written below an [includeIf] block (or an after-main [include] block) would
// override it. The includeIf blocks themselves have no such limit.
func newKeyLimit(lines []string, section string) int {
	secName, _, _ := splitIniSection(section)
	if strings.EqualFold(secName, "includeIf") {
		return len(lines)
	}
	isInclude := strings.EqualFold(secName, "include")
	seenMain := false
	for i, line := range lines {
		hdr := normalizeSectionName(line)
		if hdr == "" {
			continue
		}
		curSec, _, _ := splitIniSection(hdr)
		if strings.EqualFold(curSec, "includeIf") {
			// Unindented comments right above the block describe it, so they stay attached.
			for i > 0 && (strings.HasPrefix(lines[i-1], "#") || strings.HasPrefix(lines[i-1], ";")) {
				i--
			}
			return i
		}
		if strings.EqualFold(curSec, "include") {
			if !isInclude && seenMain {
				for i > 0 && (strings.HasPrefix(lines[i-1], "#") || strings.HasPrefix(lines[i-1], ";")) {
					i--
				}
				return i
			}
			continue
		}
		seenMain = true
	}
	return len(lines)
}

func rewriteIncludesInOrder(content string, beforeMain, afterMain []string) string {
	cleaned := deleteIniKeyPruningEmpty(content, "include", "path")
	lines := splitPreservingLines(cleaned)

	for len(lines) > 0 && strings.TrimSpace(lines[0]) == "" {
		lines = lines[1:]
	}

	if len(afterMain) > 0 {
		limit := newKeyLimit(lines, "include")
		body := make([]string, 0, len(afterMain))
		for _, p := range afterMain {
			body = append(body, "\tpath = "+formatGitConfigValue(p))
		}
		lines = insertIniSection(lines, limit, "include", body...)
	}

	if len(beforeMain) > 0 {
		top := make([]string, 0, len(beforeMain)+2)
		top = append(top, "[include]")
		for _, p := range beforeMain {
			top = append(top, "\tpath = "+formatGitConfigValue(p))
		}
		if len(lines) > 0 {
			top = append(top, "")
		}
		lines = append(top, lines...)
	}

	return joinLines(lines)
}

// insertIniSection adds a new section at limit, separated by blank lines from its neighbours.
func insertIniSection(lines []string, limit int, section string, body ...string) []string {
	out := make([]string, 0, len(lines)+len(body)+3)
	out = append(out, lines[:limit]...)
	if limit > 0 && strings.TrimSpace(lines[limit-1]) != "" {
		out = append(out, "")
	}
	out = append(out, "["+section+"]")
	out = append(out, body...)
	if limit < len(lines) {
		out = append(out, "")
	}
	return append(out, lines[limit:]...)
}

func upsertIniKey(content, section, key, value string) string {
	lines := splitPreservingLines(content)
	limit := newKeyLimit(lines, section)
	inTarget := false
	lastSectionLine := -1
	keyLine := -1
	commentedKeyLine := -1

	for i, line := range lines {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "[") && strings.HasSuffix(trimmed, "]") {
			sec := normalizeSectionName(trimmed)
			if sectionsMatch(sec, section) {
				inTarget = true
				if i < limit {
					lastSectionLine = i
				}
			} else {
				inTarget = false
			}
			continue
		}
		if !inTarget {
			continue
		}
		if trimmed != "" && i < limit {
			lastSectionLine = i
		}
		if strings.HasPrefix(trimmed, "#") || strings.HasPrefix(trimmed, ";") {
			uncommented := strings.TrimSpace(strings.TrimLeft(trimmed, "#;"))
			if k, _, ok := strings.Cut(uncommented, "="); ok && i < limit && strings.EqualFold(strings.TrimSpace(k), key) {
				commentedKeyLine = i
			}
			continue
		}
		if k, _, ok := strings.Cut(trimmed, "="); ok && strings.EqualFold(strings.TrimSpace(k), key) {
			keyLine = i
		}
	}

	formatted := fmt.Sprintf("\t%s = %s", key, value)
	if keyLine >= 0 {
		indent := leadingWhitespace(lines[keyLine])
		if indent == "" {
			indent = "\t"
		}
		lines[keyLine] = fmt.Sprintf("%s%s = %s", indent, key, value)
		return joinLines(lines)
	}
	if commentedKeyLine >= 0 {
		// Insert active line immediately after the commented line to preserve user's comment note.
		lines = insertLineAt(lines, commentedKeyLine+1, formatted)
		return joinLines(lines)
	}
	if lastSectionLine >= 0 {
		return joinLines(insertLineAt(lines, lastSectionLine+1, formatted))
	}
	return joinLines(insertIniSection(lines, limit, section, formatted))
}

func commentOrDeleteIniKey(content, section, key string, commentOut bool) string {
	lines := splitPreservingLines(content)
	inTarget := false
	out := make([]string, 0, len(lines))
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "[") && strings.HasSuffix(trimmed, "]") {
			inTarget = sectionsMatch(normalizeSectionName(trimmed), section)
			out = append(out, line)
			continue
		}
		if inTarget && !strings.HasPrefix(trimmed, "#") && !strings.HasPrefix(trimmed, ";") {
			if k, _, ok := strings.Cut(trimmed, "="); ok && strings.EqualFold(strings.TrimSpace(k), key) {
				if commentOut {
					indent := leadingWhitespace(line)
					out = append(out, indent+"#"+strings.TrimLeft(line, " \t"))
				}
				continue
			}
		}
		out = append(out, line)
	}
	return joinLines(out)
}

func hasIniSection(content, section string) bool {
	for _, line := range splitPreservingLines(content) {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "[") && strings.HasSuffix(trimmed, "]") {
			if sectionsMatch(normalizeSectionName(trimmed), section) {
				return true
			}
		}
	}
	return false
}

func renameIniSection(content, oldSection, newSection string) string {
	lines := splitPreservingLines(content)
	for i, line := range lines {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "[") && strings.HasSuffix(trimmed, "]") {
			if sectionsMatch(normalizeSectionName(trimmed), oldSection) {
				indent := leadingWhitespace(line)
				lines[i] = indent + "[" + newSection + "]"
				break
			}
		}
	}
	return joinLines(lines)
}

func removeIniSection(content, section string) string {
	lines := splitPreservingLines(content)
	skipping := false
	out := make([]string, 0, len(lines))
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "[") && strings.HasSuffix(trimmed, "]") {
			if sectionsMatch(normalizeSectionName(trimmed), section) {
				skipping = true
				continue
			}
			skipping = false
		}
		if skipping {
			continue
		}
		out = append(out, line)
	}
	return joinLines(out)
}

func replaceCredentialHelpers(content string, helpers []string) string {
	// Remove all existing [credential] sections and active helper lines, then add one clean section if non-empty.
	lines := splitPreservingLines(content)
	inCred := false
	out := make([]string, 0, len(lines))
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "[") && strings.HasSuffix(trimmed, "]") {
			if sectionsMatch(normalizeSectionName(trimmed), "credential") {
				inCred = true
				continue
			}
			inCred = false
		}
		if inCred {
			continue
		}
		out = append(out, line)
	}
	var body []string
	for _, h := range helpers {
		if h = strings.TrimSpace(h); h != "" {
			body = append(body, "\thelper = "+h)
		}
	}
	if len(body) > 0 {
		out = insertIniSection(out, newKeyLimit(out, "credential"), "credential", body...)
	}
	return joinLines(out)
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

func splitPreservingLines(s string) []string {
	if s == "" {
		return nil
	}
	s = strings.ReplaceAll(s, "\r\n", "\n")
	lines := strings.Split(s, "\n")
	if len(lines) > 0 && lines[len(lines)-1] == "" {
		lines = lines[:len(lines)-1]
	}
	return lines
}

func joinLines(lines []string) string {
	if len(lines) == 0 {
		return ""
	}
	return strings.Join(lines, "\n") + "\n"
}

func insertLineAt(lines []string, idx int, val string) []string {
	if idx < 0 {
		idx = 0
	}
	if idx >= len(lines) {
		return append(lines, val)
	}
	out := make([]string, 0, len(lines)+1)
	out = append(out, lines[:idx]...)
	out = append(out, val)
	out = append(out, lines[idx:]...)
	return out
}

func leadingWhitespace(s string) string {
	for i, r := range s {
		if r != ' ' && r != '\t' {
			return s[:i]
		}
	}
	return s
}
