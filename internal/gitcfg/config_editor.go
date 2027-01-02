package gitcfg

import (
	"errors"
	"fmt"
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
