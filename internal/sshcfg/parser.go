package sshcfg

import (
	"fmt"
	"strings"
)

type parsedBlock struct {
	kind            string // "host" or "match"
	headerLine      string
	aliases         []string
	group           string
	leadingComments []string
	rawLines        []string
	options         []HostOption
}

type parsedDoc struct {
	preamble []string
	blocks   []parsedBlock
}

// parseSSHConfig losslessly splits an SSH config file into preamble lines and Host/Match blocks.
func parseSSHConfig(content string) parsedDoc {
	lines := splitLinesClean(content)
	var doc parsedDoc
	var pendingComments []string
	currentGroup := ""
	inBlock := false
	var current parsedBlock

	flushBlock := func() {
		if inBlock {
			doc.blocks = append(doc.blocks, current)
			inBlock = false
		}
	}

	for _, line := range lines {
		trimmed := strings.TrimSpace(line)

		if isBlockStart(trimmed) {
			flushBlock()
			kind, aliases := parseBlockHeader(trimmed)
			current = parsedBlock{
				kind:            kind,
				headerLine:      trimmed,
				aliases:         aliases,
				group:           currentGroup,
				leadingComments: pendingComments,
				rawLines:        []string{trimmed},
			}
			pendingComments = nil
			inBlock = true
			continue
		}

		if !inBlock {
			// Detect group banner comments like "# home hosts" or "# chief hosts".
			if isSectionDivider(trimmed) {
				doc.preamble = append(doc.preamble, pendingComments...)
				pendingComments = []string{line}
				continue
			}
			if strings.HasPrefix(trimmed, "#") {
				if len(pendingComments) > 0 && isSectionDivider(strings.TrimSpace(pendingComments[len(pendingComments)-1])) {
					lbl := strings.TrimSpace(strings.TrimPrefix(trimmed, "#"))
					if lbl != "" {
						currentGroup = lbl
					}
					doc.preamble = append(doc.preamble, pendingComments...)
					doc.preamble = append(doc.preamble, line)
					pendingComments = nil
					continue
				}
				pendingComments = append(pendingComments, line)
				continue
			}
			if trimmed == "" {
				if len(pendingComments) > 0 {
					doc.preamble = append(doc.preamble, pendingComments...)
					pendingComments = nil
				}
				doc.preamble = append(doc.preamble, line)
				continue
			}
			// Top-level directive outside Host/Match (e.g. Include).
			if len(pendingComments) > 0 {
				doc.preamble = append(doc.preamble, pendingComments...)
				pendingComments = nil
			}
			doc.preamble = append(doc.preamble, line)
			continue
		}

		// Inside an existing Host/Match block.
		if isSectionDivider(trimmed) {
			flushBlock()
			pendingComments = []string{line}
			continue
		}
		if strings.HasPrefix(trimmed, "#") && len(current.rawLines) > 1 {
			// Check if this comment belongs to a section header right below, or to the block itself.
			if isCommentedDirective(trimmed) {
				current.rawLines = append(current.rawLines, line)
				continue
			}
		}
		if trimmed == "" {
			// Blank line ends trailing accumulation cleanly if another block follows; keep inside block only until next block.
			pendingComments = append(pendingComments, line)
			continue
		}
		// Flush any blank lines or section comments collected since last directive as part of this block if we see another directive.
		if len(pendingComments) > 0 {
			// If previous pending comment was a section divider, the block actually ended before it.
			hasDivider := false
			for _, pc := range pendingComments {
				if isSectionDivider(strings.TrimSpace(pc)) {
					hasDivider = true
					break
				}
			}
			if hasDivider {
				flushBlock()
				for _, pc := range pendingComments {
					t := strings.TrimSpace(pc)
					if strings.HasPrefix(t, "#") && !isSectionDivider(t) {
						if lbl := strings.TrimSpace(strings.TrimPrefix(t, "#")); lbl != "" {
							currentGroup = lbl
						}
					}
				}
				// Re-start non-block accumulation with current line as directive? Keep simple: attach divider to next block's leadingComments.
			} else {
				current.rawLines = append(current.rawLines, pendingComments...)
				pendingComments = nil
			}
		}

		current.rawLines = append(current.rawLines, line)
		if opt, ok := parseDirective(trimmed); ok {
			current.options = append(current.options, opt)
		}
	}

	flushBlock()
	if len(pendingComments) > 0 && len(doc.blocks) == 0 {
		doc.preamble = append(doc.preamble, pendingComments...)
	} else if len(pendingComments) > 0 {
		// Trailing blank lines/comments after last block belong in trailingComments of last block only if non-empty.
		for _, pc := range pendingComments {
			if strings.TrimSpace(pc) != "" {
				doc.blocks[len(doc.blocks)-1].rawLines = append(doc.blocks[len(doc.blocks)-1].rawLines, pc)
			}
		}
	}
	return doc
}

func renderBlockLines(kind string, aliases []string, opts []HostOption) []string {
	var out []string
	header := "Host " + strings.Join(aliases, " ")
	if kind == "match" {
		header = "Match " + strings.Join(aliases, " ")
	}
	out = append(out, header)
	for _, o := range opts {
		k := strings.TrimSpace(o.Key)
		v := strings.TrimSpace(o.Value)
		if k == "" || v == "" {
			continue
		}
		out = append(out, fmt.Sprintf("    %s %s", k, v))
	}
	return out
}

func renderSSHDoc(doc parsedDoc) string {
	var lines []string
	lines = append(lines, doc.preamble...)
	for i, b := range doc.blocks {
		if len(lines) > 0 && strings.TrimSpace(lines[len(lines)-1]) != "" {
			lines = append(lines, "")
		}
		if len(b.leadingComments) > 0 {
			for _, lc := range b.leadingComments {
				// Avoid doubling blank lines.
				if strings.TrimSpace(lc) == "" && len(lines) > 0 && strings.TrimSpace(lines[len(lines)-1]) == "" {
					continue
				}
				lines = append(lines, lc)
			}
		}
		lines = append(lines, b.rawLines...)
		if i == len(doc.blocks)-1 {
			break
		}
	}
	// Trim trailing blank lines, ensure single trailing newline.
	for len(lines) > 0 && strings.TrimSpace(lines[len(lines)-1]) == "" {
		lines = lines[:len(lines)-1]
	}
	if len(lines) == 0 {
		return ""
	}
	return strings.Join(lines, "\n") + "\n"
}

func isBlockStart(trimmed string) bool {
	if trimmed == "" || strings.HasPrefix(trimmed, "#") {
		return false
	}
	fields := strings.Fields(trimmed)
	if len(fields) < 2 {
		return false
	}
	return strings.EqualFold(fields[0], "Host") || strings.EqualFold(fields[0], "Match")
}

func parseBlockHeader(trimmed string) (kind string, aliases []string) {
	fields := strings.Fields(trimmed)
	if len(fields) == 0 {
		return "host", nil
	}
	if strings.EqualFold(fields[0], "Match") {
		return "match", fields[1:]
	}
	return "host", fields[1:]
}

func isSectionDivider(trimmed string) bool {
	return strings.HasPrefix(trimmed, "####")
}

func isCommentedDirective(trimmed string) bool {
	uncommented := strings.TrimSpace(strings.TrimLeft(trimmed, "#"))
	for _, prefix := range []string{"HostName", "Hostname", "User", "Port", "IdentityFile", "IdentityAgent", "ForwardAgent", "ProxyJump", "ProxyCommand"} {
		if strings.HasPrefix(uncommented, prefix+" ") || strings.HasPrefix(uncommented, prefix+"\t") || strings.HasPrefix(uncommented, prefix+"=") {
			return true
		}
	}
	return false
}

func parseDirective(trimmed string) (HostOption, bool) {
	if trimmed == "" || strings.HasPrefix(trimmed, "#") {
		return HostOption{}, false
	}
	if k, v, ok := strings.Cut(trimmed, "="); ok && !strings.ContainsAny(strings.TrimSpace(k), " \t") {
		return HostOption{Key: strings.TrimSpace(k), Value: strings.TrimSpace(v)}, true
	}
	fields := strings.Fields(trimmed)
	if len(fields) < 2 {
		return HostOption{}, false
	}
	key := fields[0]
	idx := strings.Index(trimmed, key)
	val := strings.TrimSpace(trimmed[idx+len(key):])
	return HostOption{Key: key, Value: val}, true
}

func splitLinesClean(s string) []string {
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
