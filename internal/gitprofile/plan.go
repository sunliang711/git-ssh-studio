package gitprofile

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"path"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"

	"git-ssh-studio/internal/gitcfg"
)

// Overlap kinds: how a setting already in the target's ~/.gitconfig relates to the profile.
const (
	overlapSame      = "same"
	overlapDifferent = "different"
	overlapStack     = "stack"
	overlapIdentity  = "identity"
)

// Overlap is a setting written directly in the target's ~/.gitconfig that the profile also covers.
// The existing value wins until it is removed.
type Overlap struct {
	ID            string   `json:"id"`
	Kind          string   `json:"kind"`
	TargetValues  []string `json:"target_values"`
	ProfileValues []string `json:"profile_values"`
	// MasksIdentity marks values that would also override the per-directory identities.
	MasksIdentity bool `json:"masks_identity,omitempty"`
}

type plannedFile struct {
	Rel    string
	Old    string
	Exists bool
	New    string
	Remove bool
}

func (f plannedFile) changed() bool {
	return f.Remove || !f.Exists || f.Old != f.New
}

type plan struct {
	// Files are ordered so that ~/.gitconfig comes last: an interrupted run never leaves it pointing
	// at files that are not there yet.
	Files    []plannedFile
	Overlaps []Overlap
	Warnings []string
}

// id fingerprints the exact edit, so that what gets written is what the user saw in the preview.
func (p *plan) id() string {
	h := sha256.New()
	for _, f := range p.Files {
		fmt.Fprintf(h, "%s\x00%t\x00%t\x00%d\x00%s%d\x00%s", f.Rel, f.Exists, f.Remove, len(f.Old), f.Old, len(f.New), f.New)
	}
	return hex.EncodeToString(h.Sum(nil))[:24]
}

func makePlan(b *bundle, snap *snapshot, removeKeys []string) (*plan, error) {
	p := &plan{Overlaps: []Overlap{}, Warnings: []string{}}
	add := func(rel, content string) {
		old, exists := snap.Files[rel]
		p.Files = append(p.Files, plannedFile{Rel: rel, Old: old, Exists: exists, New: content})
	}
	for _, name := range b.fileNames() {
		add(managedFilePath(name), b.Files[name])
	}
	add(managedFileRel, b.Config)

	var stale []string
	for rel := range snap.Files {
		name, ok := strings.CutPrefix(rel, managedFiles+"/")
		if _, used := b.Files[name]; ok && !used && validFileName.MatchString(name) {
			stale = append(stale, rel)
		}
	}
	sort.Strings(stale)
	for _, rel := range stale {
		p.Files = append(p.Files, plannedFile{Rel: rel, Old: snap.Files[rel], Exists: true, Remove: true})
	}

	main := snap.Files[mainConfigRel]
	entries, err := parseConfig(main)
	if err != nil {
		return nil, fmt.Errorf("目标的 ~/.gitconfig %w", err)
	}
	p.Overlaps = findOverlaps(b, entries)
	updated, err := planMainConfig(main, entries, snap.Home, p.Overlaps, removeKeys)
	if err != nil {
		return nil, err
	}
	add(mainConfigRel, updated)

	linked, first := includesManaged(entries, snap.Home)
	if linked && !first {
		p.Warnings = append(p.Warnings, "对方 ~/.gitconfig 里引入档案的那一行不在最前面，位置没有改动；写在它前面的同名设置会被档案覆盖")
	}
	p.Warnings = append(p.Warnings, otherIncludeWarnings(b, snap)...)
	p.Warnings = append(p.Warnings, portabilityWarnings(b, snap)...)
	return p, nil
}

func planMainConfig(main string, entries []gitcfg.ConfigEntry, home string, overlaps []Overlap, removeKeys []string) (string, error) {
	updated := main
	if len(removeKeys) > 0 {
		settings := settingsByID(entries)
		var ops []gitcfg.ConfigOp
		for _, id := range removeKeys {
			// Only settings the profile covers may be removed.
			if slices.ContainsFunc(overlaps, func(o Overlap) bool { return o.ID == id }) {
				ops = append(ops, settings[id].op("delete"))
			}
		}
		var err error
		if updated, err = editConfig(main, ops); err != nil {
			return "", err
		}
	}
	if linked, _ := includesManaged(entries, home); !linked {
		// The include goes first so that whatever this computer already has keeps priority.
		block := "[include]\n\tpath = ~/" + managedFileRel + "\n"
		if updated = withFinalNewline(updated); updated != "" {
			block += "\n"
		}
		updated = block + updated
	}
	return updated, nil
}

func findOverlaps(b *bundle, entries []gitcfg.ConfigEntry) []Overlap {
	profile := settingsByID(b.Entries)
	identity := settingsByID(b.Identity)
	out := []Overlap{}
	for _, have := range groupEntries(entries) {
		if have.ID == "include.path" {
			continue
		}
		own, inProfile := profile[have.ID]
		ident, inIdentity := identity[have.ID]
		o := Overlap{ID: have.ID, TargetValues: have.Values, ProfileValues: own.Values, MasksIdentity: inIdentity}
		switch {
		case inProfile && slices.Equal(own.Values, have.Values):
			o.Kind = overlapSame
		case inProfile && isMultiValued(have.ID):
			o.Kind = overlapStack
		case inProfile:
			o.Kind = overlapDifferent
		case inIdentity:
			o.Kind, o.ProfileValues = overlapIdentity, ident.Values
		default:
			continue
		}
		out = append(out, o)
	}
	return out
}

// otherIncludeWarnings points out settings in the target's other included files that beat the profile.
func otherIncludeWarnings(b *bundle, snap *snapshot) []string {
	profile := settingsByID(b.Entries)
	mainPath, managed := path.Join(snap.Home, mainConfigRel), path.Join(snap.Home, managedFileRel)
	byOrigin := make(map[string][]string)
	var origins []string
	for _, e := range snap.Effective {
		origin := path.Clean(e.Origin)
		id := entryID(e.ConfigEntry)
		if _, covered := profile[id]; !covered || origin == mainPath || origin == managed || isMultiValued(id) {
			continue
		}
		if _, seen := byOrigin[origin]; !seen {
			origins = append(origins, origin)
		}
		if !slices.Contains(byOrigin[origin], id) {
			byOrigin[origin] = append(byOrigin[origin], id)
		}
	}
	var out []string
	for _, origin := range origins {
		display := origin
		if rest, ok := strings.CutPrefix(origin, snap.Home+"/"); ok {
			display = "~/" + rest
		}
		out = append(out, fmt.Sprintf("对方引入的 %s 也设置了 %s，会盖过档案里的值", display, strings.Join(byOrigin[origin], "、")))
	}
	return out
}

var homePathRegex = regexp.MustCompile(`(?:^|[\s"'=:!])(/(?:Users|home)/[^/\s"']+)`)

// probesFor lists the paths ("~/x", "/x") and commands ("cmd:x") a profile needs on the target.
func probesFor(b *bundle) []string {
	var probes []string
	for _, e := range slices.Concat(b.Entries, b.Identity) {
		if probe := probeFor(e); probe != "" && !slices.Contains(probes, probe) {
			probes = append(probes, probe)
		}
	}
	if signsWithGPG(b) {
		probes = append(probes, "cmd:gpg")
	}
	return probes
}

func probeFor(e gitcfg.ConfigEntry) string {
	value := strings.TrimSpace(e.Value)
	isPath := strings.HasPrefix(value, "/") || strings.HasPrefix(value, "~/")
	id := entryID(e)
	switch {
	case strings.HasPrefix(value, fileRefPrefix), value == "", strings.ContainsAny(value, "\r\n"):
		return ""
	case id == "core.editor", id == "core.pager":
		word := strings.Fields(value)[0]
		if strings.ContainsAny(word, "\"'\\$`") {
			return ""
		}
		if strings.HasPrefix(word, "/") || strings.HasPrefix(word, "~/") {
			return word
		}
		return "cmd:" + word
	case strings.HasPrefix(id, "credential.") && strings.HasSuffix(id, ".helper"):
		if strings.HasPrefix(value, "/") {
			return strings.Fields(value)[0]
		}
		return ""
	case !isPath:
		return ""
	case isPathSetting(id), id == "core.excludesfile", id == "core.attributesfile", id == "commit.template",
		id == "gpg.ssh.allowedsignersfile":
		return value
	case isSection(e.Section, "includeIf"):
		return value
	}
	return ""
}

func lastValue(settings map[string]setting, id string) string {
	values := settings[id].Values
	if len(values) == 0 {
		return ""
	}
	return values[len(values)-1]
}

func signsWithGPG(b *bundle) bool {
	s := settingsByID(b.Entries)
	format := lastValue(s, "gpg.format")
	return strings.EqualFold(lastValue(s, "commit.gpgsign"), "true") &&
		(format == "" || strings.EqualFold(format, "openpgp")) && lastValue(s, "gpg.program") == ""
}

// portabilityWarnings reports settings that will not work on the target as they are.
func portabilityWarnings(b *bundle, snap *snapshot) []string {
	var out []string
	warn := func(format string, args ...any) {
		if msg := fmt.Sprintf(format, args...); !slices.Contains(out, msg) {
			out = append(out, msg)
		}
	}
	for _, name := range b.Missing {
		warn("档案里缺少附属文件 %s，引用它的设置不会生效", name)
	}
	all := slices.Concat(b.Entries, b.Identity)
	for _, e := range all {
		id := entryID(e)
		if probe := probeFor(e); probe != "" && !snap.Found[probe] {
			if name, isCmd := strings.CutPrefix(probe, "cmd:"); isCmd {
				warn("%s 用到的命令 %s 在对方机器上找不到", id, name)
			} else {
				warn("%s 指向的 %s 在对方机器上不存在", id, probe)
			}
			continue
		}
		if strings.HasPrefix(id, "credential.") && strings.HasSuffix(id, ".helper") {
			switch {
			case strings.HasPrefix(e.Value, "osxkeychain") && snap.OS != "Darwin":
				warn("%s = osxkeychain 只能在 macOS 上使用", id)
			case strings.HasPrefix(e.Value, "libsecret") && snap.OS != "Linux":
				warn("%s = libsecret 只能在 Linux 上使用", id)
			}
		}
		for _, m := range homePathRegex.FindAllStringSubmatch(e.Value, -1) {
			if m[1] != snap.Home {
				warn("%s 里写死了别的主目录 %s", id, m[1])
			}
		}
	}
	if signsWithGPG(b) && !snap.Found["cmd:gpg"] {
		warn("开启了提交签名，但对方机器没有 gpg，提交会失败")
	}
	major, minor, ok := gitVersion(snap.GitVersion)
	older := func(wantMajor, wantMinor int) bool {
		return ok && (major < wantMajor || major == wantMajor && minor < wantMinor)
	}
	for _, e := range all {
		switch {
		case isSection(e.Section, "includeIf") && older(2, 13):
			warn("对方的 git %s 太旧，不支持按目录切换身份（需要 2.13）", snap.GitVersion)
		case strings.HasPrefix(e.Subsection, "hasconfig:") && older(2, 36):
			warn("对方的 git %s 太旧，不支持按仓库地址切换身份（需要 2.36）", snap.GitVersion)
		case entryID(e) == "gpg.format" && e.Value == "ssh" && older(2, 34):
			warn("对方的 git %s 太旧，不支持 SSH 签名（需要 2.34）", snap.GitVersion)
		}
	}
	return out
}

func gitVersion(v string) (major, minor int, ok bool) {
	parts := strings.SplitN(v, ".", 3)
	if len(parts) < 2 {
		return 0, 0, false
	}
	major, errMajor := strconv.Atoi(parts[0])
	minor, errMinor := strconv.Atoi(parts[1])
	return major, minor, errMajor == nil && errMinor == nil
}
