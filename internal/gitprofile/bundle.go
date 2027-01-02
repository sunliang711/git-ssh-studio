package gitprofile

import (
	"fmt"
	"os"
	"path"
	"path/filepath"
	"slices"
	"sort"
	"strings"

	"ops-studio/internal/gitcfg"
)

const (
	profileMarker = "# opsctl-profile:"
	bundleHeader  = "# 由 opsctl Git 档案生成，请勿手改：再次应用时会被覆盖。\n"
)

// bundle is the finished result for one computer: the merged config and the files it points at.
type bundle struct {
	Machine string
	// At is where the profile gets installed.
	At      layout
	Config  string
	Files   map[string]string
	Missing []string
	Entries []gitcfg.ConfigEntry
	// Identity holds settings of conditional identity files, which apply only inside some repositories.
	Identity []gitcfg.ConfigEntry
}

// splitAtIncludeIf separates plain settings from the first [includeIf] block onwards.
func splitAtIncludeIf(content string) (head, tail string) {
	lines := strings.SplitAfter(content, "\n")
	for i, line := range lines {
		if !strings.HasPrefix(strings.ToLower(strings.TrimSpace(line)), "[includeif") {
			continue
		}
		// Comments directly above the block describe it.
		for i > 0 && strings.HasPrefix(strings.TrimSpace(lines[i-1]), "#") {
			i--
		}
		return strings.Join(lines[:i], ""), strings.Join(lines[i:], "")
	}
	return content, ""
}

// buildBundle merges the layers. Git lets later lines win, so the machine layer follows the shared one,
// and the conditional identities of both layers come last: a plain setting after them would defeat them.
func (s *Service) buildBundle(store, machine string) (*bundle, error) {
	layers := make([]*Layer, 0, 2)
	common, err := s.loadLayer(store, "")
	if err != nil {
		return nil, err
	}
	layers = append(layers, common)
	if machine != "" {
		l, err := s.loadLayer(store, machine)
		if err != nil {
			return nil, err
		}
		layers = append(layers, l)
	}

	var sb strings.Builder
	sb.WriteString(bundleHeader)
	fmt.Fprintf(&sb, "%s %s\n", profileMarker, machine)
	tails := make([]string, len(layers))
	write := func(text string) {
		if text = strings.Trim(withFinalNewline(text), "\n"); text != "" {
			sb.WriteString("\n" + text + "\n")
		}
	}
	files := make(map[string]string)
	for i, l := range layers {
		if l.Problem != "" {
			return nil, fmt.Errorf("%s %s，请先修好", layerLabel(l.Machine), l.Problem)
		}
		head, tail := splitAtIncludeIf(l.Content)
		write(head)
		tails[i] = tail
		for _, f := range l.Files {
			files[f.Name] = withFinalNewline(f.Content)
		}
	}
	for _, tail := range tails {
		write(tail)
	}

	at := s.layout()
	b := &bundle{Machine: machine, At: at, Config: at.expandFileRefs(sb.String()), Files: make(map[string]string)}
	if b.Entries, err = parseConfig(sb.String()); err != nil {
		return nil, err
	}
	lookup := func(name string) (string, bool) {
		content, ok := files[name]
		return content, ok
	}
	for i, e := range b.Entries {
		found, missing := referencedFiles(e.Value, lookup)
		b.Entries[i].Value = at.expandFileRefs(e.Value)
		for _, name := range found {
			b.Files[name] = at.expandFileRefs(files[name])
		}
		b.Missing = append(b.Missing, missing...)
		if isSection(e.Section, "includeIf") {
			for _, name := range found {
				if entries, err := parseConfig(b.Files[name]); err == nil {
					b.Identity = append(b.Identity, entries...)
				}
			}
		}
	}
	return b, nil
}

func (b *bundle) fileNames() []string {
	names := make([]string, 0, len(b.Files))
	for name := range b.Files {
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}

// bundleFor merges the layers of a machine. The shared layer alone is never installed: a computer that
// needs nothing else still gets a machine, with no settings of its own.
func (s *Service) bundleFor(machine string) (*bundle, error) {
	machine, err := normalizeMachine(machine)
	if err != nil {
		return nil, err
	}
	store, err := s.storeDir()
	if err != nil {
		return nil, err
	}
	return s.buildBundle(store, machine)
}

// profileOf reads which machine a generated config belongs to.
func profileOf(config string) (machine string, ok bool) {
	for _, line := range strings.Split(config, "\n") {
		if rest, found := strings.CutPrefix(line, profileMarker); found {
			return strings.TrimSpace(rest), true
		}
	}
	return "", false
}

// installed is a profile found on this computer.
type installed struct {
	config, machine string
	// linked tells whether ~/.gitconfig includes it.
	linked bool
	// moved is set while ~/.gitconfig still uses the profile in another folder, after OPSCTL_GIT_DIR changed.
	moved bool
}

func readProfile(file string) (p installed, ok bool) {
	raw, err := os.ReadFile(file)
	if err != nil {
		return p, false
	}
	p.config = string(raw)
	p.machine, ok = profileOf(p.config)
	return p, ok
}

// installedProfile finds the profile in use on this computer, or else one that is installed but not included.
func (s *Service) installedProfile() (installed, bool) {
	at := s.layout()
	var entries []gitcfg.ConfigEntry
	if main, err := os.ReadFile(s.Paths.GitConfig); err == nil {
		entries, _ = parseConfig(string(main))
	}
	current := path.Join(s.Paths.HomeDir, at.config())
	// Git lets the last include win.
	for _, e := range slices.Backward(entries) {
		if entryID(e) != "include.path" {
			continue
		}
		file := includedFile(s.Paths.HomeDir, e.Value)
		if used, found := readProfile(file); found {
			used.linked, used.moved = true, file != current
			return used, true
		}
	}
	p, ok := readProfile(current)
	p.linked, _ = at.linked(entries, s.Paths.HomeDir)
	return p, ok
}

func (s *Service) localStatus(store string) LocalStatus {
	p, ok := s.installedProfile()
	if !ok {
		return LocalStatus{}
	}
	st := LocalStatus{Installed: true, Machine: p.machine, Linked: p.linked}
	if p.moved {
		return st
	}
	b, err := s.buildBundle(store, p.machine)
	if err != nil {
		return st
	}
	st.UpToDate = b.Config == p.config
	for name, content := range b.Files {
		have, err := os.ReadFile(filepath.Join(s.Paths.HomeDir, filepath.FromSlash(b.At.files()+name)))
		if err != nil || string(have) != content {
			st.UpToDate = false
		}
	}
	return st
}
