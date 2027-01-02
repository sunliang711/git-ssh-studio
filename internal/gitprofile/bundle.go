package gitprofile

import (
	"archive/zip"
	"bytes"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"git-ssh-studio/internal/gitcfg"
)

const (
	profileMarker = "# gsctl-profile:"
	bundleHeader  = "# 由 gsctl Git 档案生成，请勿手改：再次应用时会被覆盖。\n"
)

// bundle is the finished result for one computer: the merged config and the files it points at.
type bundle struct {
	Machine string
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

	b := &bundle{Machine: machine, Config: sb.String(), Files: make(map[string]string)}
	if b.Entries, err = parseConfig(b.Config); err != nil {
		return nil, err
	}
	lookup := func(name string) (string, bool) {
		content, ok := files[name]
		return content, ok
	}
	for _, e := range b.Entries {
		found, missing := referencedFiles(e.Value, lookup)
		for _, name := range found {
			b.Files[name] = files[name]
		}
		b.Missing = append(b.Missing, missing...)
		if isSection(e.Section, "includeIf") {
			for _, name := range found {
				if entries, err := parseConfig(files[name]); err == nil {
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

// installedProfile reads the profile installed on this computer and the machine it was made for.
func (s *Service) installedProfile() (config, machine string, ok bool) {
	raw, err := os.ReadFile(filepath.Join(s.Paths.HomeDir, filepath.FromSlash(managedFileRel)))
	if err != nil {
		return "", "", false
	}
	machine, ok = profileOf(string(raw))
	return string(raw), machine, ok
}

func (s *Service) localStatus(store string) LocalStatus {
	config, machine, ok := s.installedProfile()
	if !ok {
		return LocalStatus{}
	}
	st := LocalStatus{Installed: true, Machine: machine}
	if main, err := os.ReadFile(s.Paths.GitConfig); err == nil {
		if entries, err := parseConfig(string(main)); err == nil {
			st.Linked, _ = includesManaged(entries, s.Paths.HomeDir)
		}
	}
	b, err := s.buildBundle(store, machine)
	if err != nil {
		return st
	}
	st.UpToDate = b.Config == config
	for name, content := range b.Files {
		have, err := os.ReadFile(filepath.Join(s.Paths.HomeDir, filepath.FromSlash(managedFilePath(name))))
		if err != nil || string(have) != content {
			st.UpToDate = false
		}
	}
	return st
}

// ExportFile is one file of an exported profile.
type ExportFile struct {
	Name    string `json:"name"`
	Content string `json:"content"`
}

// Export is a profile ready to be copied by hand.
type Export struct {
	Filename string       `json:"filename"`
	Config   string       `json:"config"`
	Files    []ExportFile `json:"files"`
	// Zip holds the config, attached files and instructions.
	Zip []byte `json:"zip"`
}

const exportReadme = `手动安装这份 Git 配置（在目标机器上执行）

1. 解压后进入这个目录，复制文件：

   mkdir -p ~/.config/gsctl/git/files
   cp profile.gitconfig ~/.config/gsctl/git/
   [ -d files ] && cp files/* ~/.config/gsctl/git/files/

2. 在 ~/.gitconfig 的最前面加上两行（文件不存在就新建）：

   [include]
       path = ~/.config/gsctl/git/profile.gitconfig

~/.gitconfig 里已有的同名设置会优先生效；想改用这份配置里的值，把旧的删掉即可。
`

// Export renders a profile for manual installation.
func (s *Service) Export(machine string) (*Export, error) {
	b, err := s.bundleFor(machine)
	if err != nil {
		return nil, err
	}
	if len(b.Missing) > 0 {
		return nil, errors.New("缺少附属文件: " + strings.Join(b.Missing, "、"))
	}
	root := "gsctl-git-" + b.Machine
	res := &Export{Filename: root + ".zip", Config: b.Config, Files: []ExportFile{}}

	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	add := func(name, content string) error {
		w, err := zw.Create(root + "/" + name)
		if err != nil {
			return err
		}
		_, err = w.Write([]byte(content))
		return err
	}
	if err := add("README.txt", exportReadme); err != nil {
		return nil, err
	}
	if err := add("profile.gitconfig", b.Config); err != nil {
		return nil, err
	}
	for _, name := range b.fileNames() {
		if err := add("files/"+name, b.Files[name]); err != nil {
			return nil, err
		}
		res.Files = append(res.Files, ExportFile{Name: name, Content: b.Files[name]})
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	res.Zip = buf.Bytes()
	return res, nil
}
