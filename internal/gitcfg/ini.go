package gitcfg

import (
	"fmt"
	"strings"
)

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
