package gitcfg

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// ConfigOp describes a single lossless mutation on a Git INI config file.
type ConfigOp struct {
	Action     string   `json:"action"` // "set", "delete", "replace_all"
	Section    string   `json:"section"`
	Subsection string   `json:"subsection,omitempty"`
	Key        string   `json:"key"`
	Value      string   `json:"value,omitempty"`
	Values     []string `json:"values,omitempty"`
}

// UpdateConfigRequest applies a batch of lossless INI operations to ~/.gitconfig or an included sub-file.
type UpdateConfigRequest struct {
	TargetFile string     `json:"target_file,omitempty"`
	Summary    string     `json:"summary,omitempty"`
	Ops        []ConfigOp `json:"ops"`
	DryRun     bool       `json:"dry_run"`
}

// UpdateConfig applies structured set/delete/replace_all operations losslessly to a managed Git config file.
func (e *Editor) UpdateConfig(req UpdateConfigRequest) (*EditPreviewResponse, error) {
	w := e.newWorkset()
	if err := w.updateConfig(req); err != nil {
		return nil, err
	}
	summary := strings.TrimSpace(req.Summary)
	if summary == "" {
		target := req.TargetFile
		if target == "" {
			target = e.Paths.GitConfig
		}
		summary = "更新 Git 配置: " + e.Paths.CollapseHome(target)
	}
	return w.commit(summary, req.DryRun)
}

func (w *workset) updateConfig(req UpdateConfigRequest) error {
	if len(req.Ops) == 0 {
		return errors.New("至少需要一个配置变更操作")
	}
	target, _, err := w.openGitConfig(req.TargetFile)
	if err != nil {
		return err
	}

	updated, err := ApplyOps(target.content, req.Ops)
	if err != nil {
		return err
	}
	target.content = updated
	return nil
}

// ApplyOps applies structured edits to the text of a Git config file and keeps comments and layout.
func ApplyOps(content string, ops []ConfigOp) (string, error) {
	updated := content
	for _, op := range ops {
		sec := strings.TrimSpace(op.Section)
		key := strings.TrimSpace(op.Key)
		if sec == "" || key == "" {
			return "", errors.New("section 和 key 不能为空")
		}
		if strings.ContainsAny(sec, " \t\r\n[]\"") || strings.ContainsAny(key, " \t\r\n=[]") {
			return "", fmt.Errorf("无效的配置键名: %s.%s", sec, key)
		}
		header := formatIniSectionHeader(sec, op.Subsection)

		switch op.Action {
		case "set":
			updated = upsertIniKey(updated, header, key, formatGitConfigValue(op.Value))
		case "delete":
			updated = deleteIniKeyPruningEmpty(updated, header, key)
		case "replace_all":
			formatted := make([]string, 0, len(op.Values))
			for _, v := range op.Values {
				formatted = append(formatted, formatGitConfigValue(v))
			}
			updated = replaceAllIniKey(updated, header, key, formatted)
		default:
			return "", fmt.Errorf("不支持的操作类型: %q", op.Action)
		}
	}
	return updated, nil
}

// RenderEntries writes parsed entries back as Git config text, in the given order.
func RenderEntries(entries []ConfigEntry) string {
	var sb strings.Builder
	current := ""
	for _, e := range entries {
		if header := formatIniSectionHeader(e.Section, e.Subsection); header != current {
			if current != "" {
				sb.WriteByte('\n')
			}
			sb.WriteString("[" + header + "]\n")
			current = header
		}
		sb.WriteString(strings.TrimRight("\t"+e.Key+" = "+formatGitConfigValue(e.Value), " ") + "\n")
	}
	return sb.String()
}

func (e *Editor) resolveWritableGitConfig(rawTarget string) (string, os.FileMode, error) {
	return e.resolveWritableGitConfigWithOpts(rawTarget, false)
}

func (e *Editor) resolveWritableGitConfigWithOpts(rawTarget string, allowExternal bool) (string, os.FileMode, error) {
	rawTarget = strings.TrimSpace(rawTarget)
	if rawTarget == "" {
		return e.Paths.GitConfig, 0o600, nil
	}
	return e.resolveWritablePathWithOpts(rawTarget, 0o644, allowExternal, true)
}

func (e *Editor) resolveWritablePathWithOpts(
	rawTarget string,
	defaultMode os.FileMode,
	allowExternal bool,
	gitConfigMode bool,
) (string, os.FileMode, error) {
	expanded := e.Paths.ExpandHome(strings.TrimSpace(rawTarget))
	if !filepath.IsAbs(expanded) {
		expanded = filepath.Join(filepath.Dir(e.Paths.GitConfig), expanded)
	}
	clean := filepath.Clean(expanded)
	if clean == e.Paths.GitConfig {
		return clean, 0o600, nil
	}

	if e.Paths.IsSensitivePath(clean) {
		return "", 0, fmt.Errorf("禁止修改敏感路径: %s", e.Paths.CollapseHome(clean))
	}
	if info, err := os.Stat(clean); err == nil && info.IsDir() {
		return "", 0, fmt.Errorf("目标路径是目录，请指定具体文件名: %s", e.Paths.CollapseHome(clean))
	}
	relSSH, err := filepath.Rel(e.Paths.SSHDir, clean)
	if err == nil && relSSH != ".." && !strings.HasPrefix(relSSH, ".."+string(filepath.Separator)) {
		return "", 0, fmt.Errorf("不允许通过 Git 编辑器修改 ~/.ssh 内文件: %s", e.Paths.CollapseHome(clean))
	}
	relHome, err := filepath.Rel(e.Paths.HomeDir, clean)
	inHome := err == nil && relHome != ".." && !strings.HasPrefix(relHome, ".."+string(filepath.Separator))
	if !inHome {
		if !allowExternal {
			if gitConfigMode {
				return "", 0, fmt.Errorf("只允许编辑用户主目录下的 Git 配置文件: %s", clean)
			}
			return "", 0, fmt.Errorf("路径必须在用户主目录下: %s", clean)
		}
		if isSystemProtectedPath(clean) {
			return "", 0, fmt.Errorf("禁止修改系统目录下的文件: %s", clean)
		}
	}
	return clean, defaultMode, nil
}

func isSystemProtectedPath(clean string) bool {
	protected := []string{
		"/etc",
		"/private/etc",
		"/usr",
		"/bin",
		"/sbin",
		"/System",
		"/Library",
		"/dev",
		"/proc",
		"/sys",
		"/var/db",
		"/var/root",
		"/private/var/db",
		"/private/var/root",
	}
	check := func(p string) bool {
		for _, root := range protected {
			if p == root || strings.HasPrefix(p, root+string(filepath.Separator)) {
				return true
			}
		}
		return false
	}
	if check(clean) {
		return true
	}
	// Resolve existing ancestor symlink (e.g. /etc -> /private/etc) so aliases cannot bypass protection.
	dir := filepath.Dir(clean)
	for dir != "/" && dir != "." {
		if resolved, err := filepath.EvalSymlinks(dir); err == nil {
			if check(filepath.Join(resolved, filepath.Base(clean))) {
				return true
			}
			break
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			break
		}
		dir = parent
	}
	return false
}

func formatIniSectionHeader(section, subsection string) string {
	if subsection == "" {
		return section
	}
	escaped := strings.ReplaceAll(subsection, `\`, `\\`)
	escaped = strings.ReplaceAll(escaped, `"`, `\"`)
	return fmt.Sprintf(`%s "%s"`, section, escaped)
}

func formatGitConfigValue(val string) string {
	if val == "" {
		return ""
	}
	needsQuote := strings.HasPrefix(val, " ") ||
		strings.HasPrefix(val, "\t") ||
		strings.HasSuffix(val, " ") ||
		strings.HasSuffix(val, "\t") ||
		strings.ContainsAny(val, "#;\"\\\t\n")
	if !needsQuote {
		return val
	}
	var sb strings.Builder
	sb.WriteByte('"')
	for _, r := range val {
		switch r {
		case '\\':
			sb.WriteString(`\\`)
		case '"':
			sb.WriteString(`\"`)
		case '\n':
			sb.WriteString(`\n`)
		case '\t':
			sb.WriteString(`\t`)
		default:
			sb.WriteRune(r)
		}
	}
	sb.WriteByte('"')
	return sb.String()
}

// deleteIniKeyPruningEmpty removes all active lines matching key inside section,
// and drops any emptied section header that has no remaining keys or comments.
func deleteIniKeyPruningEmpty(content, section, key string) string {
	lines := splitPreservingLines(content)
	if len(lines) == 0 {
		return ""
	}

	type block struct {
		headerLine string
		isHeader   bool
		matches    bool
		body       []string
		removed    bool
	}

	var blocks []block
	cur := block{}
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "[") && strings.HasSuffix(trimmed, "]") {
			if cur.isHeader || len(cur.body) > 0 {
				blocks = append(blocks, cur)
			}
			cur = block{
				headerLine: line,
				isHeader:   true,
				matches:    sectionsMatch(normalizeSectionName(trimmed), section),
			}
			continue
		}
		if cur.matches && !strings.HasPrefix(trimmed, "#") && !strings.HasPrefix(trimmed, ";") && trimmed != "" {
			k, _, hasEq := strings.Cut(trimmed, "=")
			keyName := strings.TrimSpace(k)
			if !hasEq {
				keyName = trimmed
			}
			if strings.EqualFold(keyName, key) {
				cur.removed = true
				continue
			}
		}
		cur.body = append(cur.body, line)
	}
	if cur.isHeader || len(cur.body) > 0 {
		blocks = append(blocks, cur)
	}

	out := make([]string, 0, len(lines))
	for _, b := range blocks {
		if b.isHeader && b.matches && b.removed {
			hasContent := false
			for _, bl := range b.body {
				if strings.TrimSpace(bl) != "" {
					hasContent = true
					break
				}
			}
			if !hasContent {
				// Prune emptied section and avoid double blank lines.
				for len(out) > 0 && strings.TrimSpace(out[len(out)-1]) == "" {
					out = out[:len(out)-1]
				}
				continue
			}
		}
		if b.isHeader {
			out = append(out, b.headerLine)
		}
		out = append(out, b.body...)
	}
	for len(out) > 0 && strings.TrimSpace(out[len(out)-1]) == "" {
		out = out[:len(out)-1]
	}
	return joinLines(out)
}

// replaceAllIniKey replaces all active occurrences of key in matching section(s) with values.
func replaceAllIniKey(content, section, key string, values []string) string {
	cleaned := deleteIniKeyPruningEmpty(content, section, key)
	if len(values) == 0 {
		return cleaned
	}

	lines := splitPreservingLines(cleaned)
	limit := newKeyLimit(lines, section)
	inTarget := false
	lastSectionLine := -1

	for i, line := range lines[:limit] {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "[") && strings.HasSuffix(trimmed, "]") {
			if sectionsMatch(normalizeSectionName(trimmed), section) {
				inTarget = true
				lastSectionLine = i
			} else {
				inTarget = false
			}
			continue
		}
		if inTarget && trimmed != "" {
			lastSectionLine = i
		}
	}

	newLines := make([]string, 0, len(values))
	for _, v := range values {
		if v == "" {
			newLines = append(newLines, fmt.Sprintf("\t%s =", key))
		} else {
			newLines = append(newLines, fmt.Sprintf("\t%s = %s", key, v))
		}
	}

	if lastSectionLine >= 0 {
		idx := lastSectionLine + 1
		out := make([]string, 0, len(lines)+len(newLines))
		out = append(out, lines[:idx]...)
		out = append(out, newLines...)
		out = append(out, lines[idx:]...)
		return joinLines(out)
	}

	return joinLines(insertIniSection(lines, limit, section, newLines...))
}
