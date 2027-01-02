package gitprofile

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"ops-studio/internal/gitcfg"
)

// setting groups every value of one key; most keys have a single value.
type setting struct {
	ID         string
	Section    string
	Subsection string
	Key        string
	Values     []string
}

func (s setting) op(action string) gitcfg.ConfigOp {
	return gitcfg.ConfigOp{Action: action, Section: s.Section, Subsection: s.Subsection, Key: s.Key, Values: s.Values}
}

func settingID(section, subsection, key string) string {
	id := strings.ToLower(section) + "."
	if subsection != "" {
		id += subsection + "."
	}
	return id + strings.ToLower(key)
}

func entryID(e gitcfg.ConfigEntry) string {
	return settingID(e.Section, e.Subsection, e.Key)
}

func groupEntries(entries []gitcfg.ConfigEntry) []setting {
	index := make(map[string]int, len(entries))
	out := make([]setting, 0, len(entries))
	for _, e := range entries {
		id := entryID(e)
		i, ok := index[id]
		if !ok {
			i = len(out)
			index[id] = i
			out = append(out, setting{ID: id, Section: e.Section, Subsection: e.Subsection, Key: e.Key})
		}
		out[i].Values = append(out[i].Values, e.Value)
	}
	return out
}

func settingsByID(entries []gitcfg.ConfigEntry) map[string]setting {
	out := make(map[string]setting)
	for _, s := range groupEntries(entries) {
		out[s.ID] = s
	}
	return out
}

func isSection(section, want string) bool {
	return strings.EqualFold(section, want)
}

// isMultiValued reports keys whose values add up in Git instead of the last one winning.
func isMultiValued(id string) bool {
	switch {
	case strings.HasPrefix(id, "credential.") && strings.HasSuffix(id, ".helper"),
		strings.HasPrefix(id, "url.") && strings.HasSuffix(id, "insteadof"),
		strings.HasPrefix(id, "http.") && strings.HasSuffix(id, ".extraheader"):
		return true
	}
	return id == "safe.directory"
}

func gitEnv(home string) []string {
	env := make([]string, 0, len(os.Environ())+2)
	for _, kv := range os.Environ() {
		if !strings.HasPrefix(kv, "HOME=") && !strings.HasPrefix(kv, "GIT_") {
			env = append(env, kv)
		}
	}
	return append(env, "HOME="+home, "GIT_CONFIG_NOSYSTEM=1")
}

// parseConfig lets git itself parse config text, without following includes.
func parseConfig(content string) ([]gitcfg.ConfigEntry, error) {
	// With includes on, git reads its input a second time for hasconfig: conditions. Standard input is
	// used up by then, so every setting after such a condition would silently disappear.
	cmd := exec.Command("git", "config", "--file", "-", "--no-includes", "--list", "-z")
	cmd.Dir = os.TempDir()
	cmd.Env = gitEnv(os.TempDir())
	cmd.Stdin = strings.NewReader(content)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		return nil, fmt.Errorf("不是有效的 Git 配置: %s", strings.TrimSpace(stderr.String()))
	}
	entries := []gitcfg.ConfigEntry{}
	for _, rec := range strings.Split(string(out), "\x00") {
		if e, ok := parseRecord(rec); ok {
			entries = append(entries, e)
		}
	}
	return entries, nil
}

func parseRecord(rec string) (gitcfg.ConfigEntry, bool) {
	name, value, hasValue := strings.Cut(rec, "\n")
	if !hasValue {
		value = "true"
	}
	first, last := strings.IndexByte(name, '.'), strings.LastIndexByte(name, '.')
	if first <= 0 || last == len(name)-1 {
		return gitcfg.ConfigEntry{}, false
	}
	e := gitcfg.ConfigEntry{Section: name[:first], Key: name[last+1:], Value: value}
	if last > first {
		e.Subsection = name[first+1 : last]
	}
	return e, true
}

type originEntry struct {
	gitcfg.ConfigEntry
	Origin string
}

// parseOriginList parses `git config --show-origin --list -z`.
func parseOriginList(out string) []originEntry {
	fields := strings.Split(out, "\x00")
	var entries []originEntry
	for i := 0; i+1 < len(fields); i += 2 {
		if e, ok := parseRecord(fields[i+1]); ok {
			entries = append(entries, originEntry{ConfigEntry: e, Origin: strings.TrimPrefix(fields[i], "file:")})
		}
	}
	return entries
}

// editConfig applies ops and then re-reads the result with git. The line editor does not understand
// every legal layout (several items on one line, continued lines), so anything that did not come out
// exactly as requested is refused instead of written.
func editConfig(content string, ops []gitcfg.ConfigOp) (string, error) {
	before, err := parseConfig(content)
	if err != nil {
		return "", err
	}
	updated, err := gitcfg.ApplyOps(content, ops)
	if err != nil {
		return "", err
	}
	after, err := parseConfig(updated)
	if err != nil {
		return "", err
	}
	want := make(map[string][]string)
	for id, s := range settingsByID(before) {
		want[id] = s.Values
	}
	for _, op := range ops {
		id := settingID(op.Section, op.Subsection, op.Key)
		switch {
		case op.Action == "set":
			values := slices.Clone(want[id])
			if len(values) == 0 {
				values = []string{""}
			}
			values[len(values)-1] = op.Value
			want[id] = values
		case op.Action == "replace_all" && len(op.Values) > 0:
			want[id] = op.Values
		default:
			delete(want, id)
		}
	}
	got := settingsByID(after)
	for id, values := range want {
		if !slices.Equal(values, got[id].Values) {
			return "", fmt.Errorf("%s 所在的配置写法比较特殊，无法自动修改，请直接编辑文件内容", id)
		}
	}
	if len(got) != len(want) {
		return "", errors.New("配置写法比较特殊，无法自动修改，请直接编辑文件内容")
	}
	return updated, nil
}

var (
	urlPassword = regexp.MustCompile(`[A-Za-z][A-Za-z0-9+.-]*://[^/\s:@"]+:[^/\s@"]+@`)
	knownToken  = regexp.MustCompile(`\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,})`)
	authHeader  = regexp.MustCompile(`(?i)authorization:\s*\S`)
	secretKey   = regexp.MustCompile(`(?i)(password|passwd|smtppass|token|secret)$`)
	// A name right before the @ makes it part of an address, such as ssh://git@files/repo.
	fileRefRegex = regexp.MustCompile(`(^|[^A-Za-z0-9._%+/-])` + fileRefPrefix + `([A-Za-z0-9._-]+)`)
)

// secretInText explains why text must not be stored in a synced folder; empty means it is fine.
func secretInText(text string) string {
	switch {
	case strings.Contains(text, "PRIVATE KEY-----"):
		return "包含私钥"
	case urlPassword.MatchString(text):
		return "地址里带有密码"
	case knownToken.MatchString(text):
		return "包含访问令牌"
	case authHeader.MatchString(text):
		return "包含认证信息"
	}
	return ""
}

func secretInEntry(e gitcfg.ConfigEntry) string {
	if secretKey.MatchString(e.Key) && e.Value != "" {
		return "看起来是密码或令牌"
	}
	return secretInText(e.Subsection + "\n" + e.Value)
}

func checkNoSecrets(entries []gitcfg.ConfigEntry) error {
	for _, e := range entries {
		if reason := secretInEntry(e); reason != "" {
			return fmt.Errorf("%s %s，档案不保存密码类内容，请留在各台机器自己的 ~/.gitconfig 里", entryID(e), reason)
		}
	}
	return nil
}

// checkFileContent validates an attached file: readable text, small, and free of secrets.
func checkFileContent(name, content string) error {
	if len(content) > maxFileBytes {
		return fmt.Errorf("附属文件 %s 超过 %d KB", name, maxFileBytes>>10)
	}
	if !utf8.ValidString(content) || strings.ContainsRune(content, 0) {
		return fmt.Errorf("附属文件 %s 不是文本文件", name)
	}
	if reason := secretInText(content); reason != "" {
		return fmt.Errorf("附属文件 %s %s，不能放进档案", name, reason)
	}
	if strings.HasSuffix(name, ".gitconfig") {
		entries, err := parseConfig(content)
		if err != nil {
			return fmt.Errorf("附属文件 %s %w", name, err)
		}
		return checkNoSecrets(entries)
	}
	return nil
}

// referencedFiles returns the attached files reachable from text, following references inside them.
func referencedFiles(text string, lookup func(name string) (string, bool)) (found []string, missing []string) {
	seen := make(map[string]bool)
	queue := []string{text}
	for len(queue) > 0 {
		cur := queue[0]
		queue = queue[1:]
		for _, m := range fileRefRegex.FindAllStringSubmatch(cur, -1) {
			name := m[2]
			if seen[name] {
				continue
			}
			seen[name] = true
			content, ok := lookup(name)
			if !ok {
				missing = append(missing, name)
				continue
			}
			found = append(found, name)
			queue = append(queue, content)
		}
	}
	return found, missing
}

// expandFileRefs replaces references to attached files with the place where they get installed.
func expandFileRefs(text string) string {
	return fileRefRegex.ReplaceAllString(text, "${1}~/"+managedFiles+"/${2}")
}

func withFinalNewline(s string) string {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	if s != "" && !strings.HasSuffix(s, "\n") {
		s += "\n"
	}
	return s
}
