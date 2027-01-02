package gitprofile

import (
	"archive/zip"
	"bytes"
	_ "embed"
	"errors"
	"io/fs"
	"slices"
	"strings"
	"time"

	"ops-studio/internal/remote"
)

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
	// Zip holds the config, attached files, an install script and instructions.
	Zip []byte `json:"zip"`
}

const exportReadme = `安装这份 Git 配置（在目标机器上执行，支持 macOS 和 Linux）

解压后进入这个目录，运行：

   sh install.sh

脚本会先备份，再复制文件并修改 ~/.gitconfig；出错会恢复原样。
想先看看会改什么，运行 sh install.sh --dry-run。
~/.gitconfig 里已有的同名设置会优先生效，脚本会列出来并问你要不要改用档案的值。


不想用脚本的话，也可以手动安装：

1. 复制文件：

   mkdir -p ~/@dir@/files
   cp profile.gitconfig ~/@dir@/
   [ -d files ] && cp files/* ~/@dir@/files/

2. 在 ~/.gitconfig 的最前面加上两行（文件不存在就新建）：

   [include]
       path = ~/@dir@/profile.gitconfig

3. 想改用这份配置里的值，把 ~/.gitconfig 里的同名设置删掉。
`

//go:embed install.sh
var installTemplate string

// installScript fills in what depends on the profile: the settings to compare with the target's
// ~/.gitconfig, and what the profile needs there.
func installScript(b *bundle) string {
	profile, identity := settingsByID(b.Entries), settingsByID(b.Identity)
	var ids []string
	for id := range profile {
		ids = append(ids, id)
	}
	for id := range identity {
		ids = append(ids, id)
	}
	slices.Sort(ids)

	var settings, needs strings.Builder
	for _, id := range slices.Compact(ids) {
		// Values of these add up, so neither side hides the other.
		if id == "include.path" || isMultiValued(id) {
			continue
		}
		line := "compare " + remote.Quote(id)
		if _, masks := identity[id]; masks {
			line += " identity"
		}
		settings.WriteString(line + "\n  ")
	}
	for _, r := range requirements(b) {
		needs.WriteString(r.shell + " || warn " + remote.Quote(r.message) + "\n  ")
	}
	return strings.NewReplacer(
		"@dir@", b.At.dir,
		"@marker@", profileMarker,
		"# @put@\n", putFunction,
		"# @settings@", strings.TrimSpace(settings.String()),
		"# @requirements@", strings.TrimSpace(needs.String()),
	).Replace(installTemplate)
}

// Export renders a profile for installation without opsctl.
func (s *Service) Export(machine string) (*Export, error) {
	b, err := s.bundleFor(machine)
	if err != nil {
		return nil, err
	}
	if len(b.Missing) > 0 {
		return nil, errors.New("缺少附属文件: " + strings.Join(b.Missing, "、"))
	}
	root := "opsctl-git-" + b.Machine
	res := &Export{Filename: root + ".zip", Config: b.Config, Files: []ExportFile{}}

	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	add := func(name, content string, mode fs.FileMode) error {
		h := &zip.FileHeader{Name: root + "/" + name, Method: zip.Deflate, Modified: time.Now()}
		h.SetMode(mode)
		w, err := zw.CreateHeader(h)
		if err != nil {
			return err
		}
		_, err = w.Write([]byte(content))
		return err
	}
	if err := add("README.txt", strings.ReplaceAll(exportReadme, "@dir@", b.At.dir), 0o644); err != nil {
		return nil, err
	}
	if err := add("install.sh", installScript(b), 0o755); err != nil {
		return nil, err
	}
	if err := add("profile.gitconfig", b.Config, 0o644); err != nil {
		return nil, err
	}
	for _, name := range b.fileNames() {
		if err := add("files/"+name, b.Files[name], 0o644); err != nil {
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
