package gitprofile

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"path"
	"slices"
	"sort"
	"strings"

	"ops-studio/internal/gitcfg"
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
	// Note tells which old folders are no longer used.
	Note string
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
		add(b.At.files()+name, b.Files[name])
	}
	add(b.At.config(), b.Config)

	// Only a folder that already holds a profile is known to contain nothing else.
	_, owned := profileOf(snap.Files[b.At.config()])
	var stale []string
	for rel := range snap.Files {
		name, ok := strings.CutPrefix(rel, b.At.files())
		if _, used := b.Files[name]; owned && ok && !used && validFileName.MatchString(name) {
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
	old := b.At.elsewhere(snap.Profiles, snap.Home)
	updated, err := planMainConfig(b.At, main, entries, snap.Home, old, p.Overlaps, removeKeys)
	if err != nil {
		return nil, err
	}
	add(mainConfigRel, updated)

	if len(old) > 0 {
		var dirs []string
		for _, value := range old {
			dirs = append(dirs, path.Dir(displayIn(snap.Home, includedFile(snap.Home, value))))
		}
		p.Note = fmt.Sprintf("档案改到 ~/%s，不再使用 %s 里的旧档案。旧的 profile.gitconfig 和 files 不会自动删除，确认没问题后可以自己清理", b.At.dir, strings.Join(dirs, "、"))
	}
	if entries, err = parseConfig(updated); err != nil {
		return nil, fmt.Errorf("修改后的 ~/.gitconfig %w", err)
	}
	if _, first := b.At.linked(entries, snap.Home); !first {
		p.Warnings = append(p.Warnings, "对方 ~/.gitconfig 里引入档案的那一行不在最前面，位置没有改动；写在它前面的同名设置会被档案覆盖")
	}
	p.Warnings = append(p.Warnings, otherIncludeWarnings(b, snap)...)
	p.Warnings = append(p.Warnings, portabilityWarnings(b, snap)...)
	return p, nil
}

func planMainConfig(at layout, main string, entries []gitcfg.ConfigEntry, home string, old []string, overlaps []Overlap, removeKeys []string) (string, error) {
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
	linked, _ := at.linked(entries, home)
	if len(old) > 0 {
		return at.replaceIncludes(updated, old, !linked)
	}
	if !linked {
		// The include goes first so that whatever this computer already has keeps priority.
		block := "[include]\n\tpath = ~/" + at.config() + "\n"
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
	known := []string{path.Join(snap.Home, mainConfigRel), path.Join(snap.Home, b.At.config())}
	for _, value := range snap.Profiles {
		known = append(known, includedFile(snap.Home, value))
	}
	byOrigin := make(map[string][]string)
	var origins []string
	for _, e := range snap.Effective {
		origin := path.Clean(e.Origin)
		id := entryID(e.ConfigEntry)
		if _, covered := profile[id]; !covered || slices.Contains(known, origin) || isMultiValued(id) {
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
		out = append(out, fmt.Sprintf("对方引入的 %s 也设置了 %s，会盖过档案里的值", displayIn(snap.Home, origin), strings.Join(byOrigin[origin], "、")))
	}
	return out
}

func displayIn(home, file string) string {
	if rest, ok := strings.CutPrefix(file, home+"/"); ok {
		return "~/" + rest
	}
	return file
}

// probesFor lists the paths ("~/x", "/x") and commands ("cmd:x") a profile needs on the target.
func probesFor(b *bundle) []string {
	var probes []string
	for _, e := range slices.Concat(b.Entries, b.Identity) {
		if probe := b.probeFor(e); probe != "" && !slices.Contains(probes, probe) {
			probes = append(probes, probe)
		}
	}
	if signsWithGPG(b) {
		probes = append(probes, "cmd:gpg")
	}
	return probes
}

func (b *bundle) probeFor(e gitcfg.ConfigEntry) string {
	value := strings.TrimSpace(e.Value)
	isPath := strings.HasPrefix(value, "/") || strings.HasPrefix(value, "~/")
	id := entryID(e)
	switch {
	case strings.HasPrefix(value, "~/"+b.At.files()), value == "", strings.ContainsAny(value, "\r\n"):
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
