package gitprofile

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"git-ssh-studio/internal/gitcfg"
	"git-ssh-studio/internal/localsettings"
	"git-ssh-studio/internal/safefs"
)

const (
	storeDirName   = "git-profiles"
	layerFileName  = "config.gitconfig"
	commonHeader   = "# 所有机器共用的 Git 设置\n"
	machineComment = "# 只用于 %s 的 Git 设置，会覆盖公共层的同名项\n"
)

var (
	validMachine  = regexp.MustCompile(`^[\p{Han}A-Za-z0-9][\p{Han}A-Za-z0-9._-]{0,63}$`)
	validFileName = regexp.MustCompile(`^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$`)
	syncConflict  = regexp.MustCompile(`(?i)(conflicted copy|sync-conflict|冲突)`)
)

func normalizeMachine(raw string) (string, error) {
	name := strings.TrimSpace(raw)
	if !validMachine.MatchString(name) || strings.HasSuffix(name, ".") {
		return "", errors.New("机器名称只能用中文、字母、数字、点、横线和下划线，最长 64 个字")
	}
	return name, nil
}

func suggestedName() string {
	host, err := os.Hostname()
	if err != nil {
		return ""
	}
	host, _, _ = strings.Cut(host, ".")
	name, err := normalizeMachine(unsafeNameChars.ReplaceAllString(host, "-"))
	if err != nil {
		return ""
	}
	return name
}

func (s *Service) storeDir() (string, error) {
	settings, err := localsettings.Load(s.Paths)
	if err != nil {
		return "", err
	}
	dir, _, err := localsettings.ResolveWorkDir(s.Paths, settings.GitWorkDir, s.Paths.StateDir)
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, storeDirName), nil
}

func layerDir(store, machine string) string {
	if machine == "" {
		return filepath.Join(store, "common")
	}
	return filepath.Join(store, "machines", machine)
}

func emptyLayerContent(machine string) string {
	if machine == "" {
		return commonHeader
	}
	return fmt.Sprintf(machineComment, machine)
}

// loadLayer reads one layer. The shared layer always exists, possibly empty.
func (s *Service) loadLayer(store, machine string) (*Layer, error) {
	dir := layerDir(store, machine)
	file := filepath.Join(dir, layerFileName)
	raw, err := os.ReadFile(file)
	if errors.Is(err, os.ErrNotExist) {
		if machine != "" {
			return nil, fmt.Errorf("%w: %s", ErrNotFound, machine)
		}
		raw = nil
	} else if err != nil {
		return nil, fmt.Errorf("读取档案失败: %w", err)
	}
	l := &Layer{
		Machine:     machine,
		DisplayPath: s.Paths.CollapseHome(file),
		Content:     string(raw),
		Entries:     []gitcfg.ConfigEntry{},
		Files:       []LayerFile{},
	}
	if entries, err := parseConfig(l.Content); err != nil {
		l.Problem = err.Error()
	} else {
		l.Entries = entries
	}

	dirEntries, err := os.ReadDir(filepath.Join(dir, "files"))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, fmt.Errorf("读取附属文件失败: %w", err)
	}
	for _, de := range dirEntries {
		if !de.Type().IsRegular() || !validFileName.MatchString(de.Name()) {
			continue
		}
		content, err := os.ReadFile(filepath.Join(dir, "files", de.Name()))
		if err != nil {
			return nil, fmt.Errorf("读取附属文件失败: %w", err)
		}
		l.Files = append(l.Files, LayerFile{Name: de.Name(), Content: string(content), UsedBy: []string{}})
	}
	l.fillUsedBy()
	l.Revision = l.revision()
	return l, nil
}

func (l *Layer) lookup(name string) (string, bool) {
	f, ok := l.file(name)
	return f.Content, ok
}

func (l *Layer) fillUsedBy() {
	for _, e := range l.Entries {
		names, _ := referencedFiles(e.Value, l.lookup)
		for i := range l.Files {
			if slices.Contains(names, l.Files[i].Name) {
				l.Files[i].UsedBy = append(l.Files[i].UsedBy, entryID(e))
			}
		}
	}
}

func (l *Layer) revision() string {
	h := sha256.New()
	fmt.Fprintf(h, "%d\n%s", len(l.Content), l.Content)
	for _, f := range l.Files {
		fmt.Fprintf(h, "%s\n%d\n%s", f.Name, len(f.Content), f.Content)
	}
	return hex.EncodeToString(h.Sum(nil))[:16]
}

func (s *Service) machineNames(store string) ([]string, error) {
	entries, err := os.ReadDir(filepath.Join(store, "machines"))
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("读取机器列表失败: %w", err)
	}
	var names []string
	for _, e := range entries {
		if !e.IsDir() || !validMachine.MatchString(e.Name()) {
			continue
		}
		if _, err := os.Stat(filepath.Join(store, "machines", e.Name(), layerFileName)); err == nil {
			names = append(names, e.Name())
		}
	}
	return names, nil
}

// State returns all layers, the work directory, and the status of this computer.
func (s *Service) State() (*State, error) {
	settings, err := localsettings.Load(s.Paths)
	if err != nil {
		return nil, err
	}
	dir, custom, err := localsettings.ResolveWorkDir(s.Paths, settings.GitWorkDir, s.Paths.StateDir)
	if err != nil {
		return nil, err
	}
	store := filepath.Join(dir, storeDirName)
	common, err := s.loadLayer(store, "")
	if err != nil {
		return nil, err
	}
	names, err := s.machineNames(store)
	if err != nil {
		return nil, err
	}
	st := &State{
		WorkDir:           dir,
		ConfiguredWorkDir: settings.GitWorkDir,
		DisplayWorkDir:    s.Paths.CollapseHome(dir),
		DefaultWorkDir:    s.Paths.CollapseHome(s.Paths.StateDir),
		IsCustomWorkDir:   custom,
		Common:            *common,
		Machines:          []Layer{},
		SuggestedName:     suggestedName(),
		SyncConflicts:     s.findSyncConflicts(store),
	}
	for _, name := range names {
		l, err := s.loadLayer(store, name)
		if err != nil {
			return nil, err
		}
		st.Machines = append(st.Machines, *l)
	}
	st.Local = s.localStatus(store)
	return st, nil
}

// findSyncConflicts lists duplicate copies left behind by Dropbox, Syncthing and similar tools.
func (s *Service) findSyncConflicts(store string) []string {
	found := []string{}
	_ = filepath.WalkDir(store, func(p string, _ fs.DirEntry, err error) error {
		if err == nil && syncConflict.MatchString(filepath.Base(p)) {
			found = append(found, s.Paths.CollapseHome(p))
		}
		return nil
	})
	return found
}

// SetWorkDirRequest switches the folder that holds the profiles; an empty value restores the default.
type SetWorkDirRequest struct {
	WorkDir         string `json:"work_dir"`
	MigrateExisting bool   `json:"migrate_existing,omitempty"`
}

// SetWorkDir changes the work directory and optionally copies the current profiles there.
func (s *Service) SetWorkDir(req SetWorkDirRequest) (*State, error) {
	oldStore, err := s.storeDir()
	if err != nil && strings.TrimSpace(req.WorkDir) != "" && req.MigrateExisting {
		return nil, err
	}
	settings, err := localsettings.Load(s.Paths)
	if err != nil {
		return nil, err
	}
	raw := strings.TrimSpace(req.WorkDir)
	dir := s.Paths.StateDir
	if raw != "" {
		if dir, err = localsettings.PrepareWorkDir(s.Paths, raw); err != nil {
			return nil, err
		}
	}
	if req.MigrateExisting {
		if err := copyStore(oldStore, filepath.Join(dir, storeDirName)); err != nil {
			return nil, err
		}
	}
	settings.GitWorkDir = raw
	if err := localsettings.Save(s.Paths, settings); err != nil {
		return nil, err
	}
	return s.State()
}

func copyStore(src, dst string) error {
	if src == "" || filepath.Clean(src) == filepath.Clean(dst) {
		return nil
	}
	if _, err := os.Stat(src); errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if _, err := os.Stat(dst); err == nil {
		return fmt.Errorf("目标目录里已经有 %s，未执行覆盖；如需直接使用那里的档案，请取消勾选迁移", storeDirName)
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return filepath.WalkDir(src, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if !d.Type().IsRegular() {
			return nil
		}
		rel, err := filepath.Rel(src, p)
		if err != nil {
			return err
		}
		data, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		return safefs.WriteFileAtomic(filepath.Join(dst, rel), data, 0o600)
	})
}

// layerEdit collects new contents for one layer before they are written together.
type layerEdit struct {
	layer  *Layer
	config string
	files  map[string]string
	remove []string
}

func newLayerEdit(l *Layer) *layerEdit {
	return &layerEdit{layer: l, config: l.Content, files: make(map[string]string)}
}

func (s *Service) writeLayers(store, summary string, edits ...*layerEdit) error {
	var changes []safefs.FileChange
	add := func(file, content string, remove bool) error {
		c, err := s.SafeFS.BuildChange(file, s.Paths.CollapseHome(file), content, 0o600)
		if err != nil {
			return err
		}
		c.Remove = remove
		changes = append(changes, c)
		return nil
	}
	for _, e := range edits {
		if strings.TrimSpace(e.config) == "" {
			e.config = emptyLayerContent(e.layer.Machine)
		}
		e.config = withFinalNewline(e.config)
		entries, err := parseConfig(e.config)
		if err != nil {
			return err
		}
		if err := checkNoSecrets(entries); err != nil {
			return err
		}
		if reason := secretInText(e.config); reason != "" {
			return fmt.Errorf("档案内容%s，请先去掉", reason)
		}
		dir := layerDir(store, e.layer.Machine)
		for name, content := range e.files {
			if !validFileName.MatchString(name) {
				return fmt.Errorf("附属文件名只能用字母、数字、点、横线和下划线: %q", name)
			}
			if err := checkFileContent(name, content); err != nil {
				return err
			}
			if err := add(filepath.Join(dir, "files", name), withFinalNewline(content), false); err != nil {
				return err
			}
		}
		if err := add(filepath.Join(dir, layerFileName), e.config, false); err != nil {
			return err
		}
		for _, name := range e.remove {
			if err := add(filepath.Join(dir, "files", name), "", true); err != nil {
				return err
			}
		}
	}
	_, err := s.SafeFS.ApplyChanges(summary, changes, nil)
	return err
}

func layerLabel(machine string) string {
	if machine == "" {
		return "公共层"
	}
	return machine
}

// SaveLayerRequest edits one layer, either with structured ops or by replacing the whole text.
type SaveLayerRequest struct {
	Machine  string            `json:"machine"`
	Revision string            `json:"revision"`
	Ops      []gitcfg.ConfigOp `json:"ops,omitempty"`
	Content  *string           `json:"content,omitempty"`
}

// openForEdit loads a layer and makes sure it is still the version the user was editing.
func (s *Service) openForEdit(store, machine, revision string) (*Layer, error) {
	if machine != "" {
		if _, err := normalizeMachine(machine); err != nil {
			return nil, err
		}
	}
	l, err := s.loadLayer(store, machine)
	if err != nil {
		return nil, err
	}
	if revision != l.Revision {
		return nil, fmt.Errorf("%w（%s 可能被另一台机器同步更新）", ErrChanged, layerLabel(machine))
	}
	return l, nil
}

// SaveLayer writes settings of one layer.
func (s *Service) SaveLayer(req SaveLayerRequest) (*State, error) {
	store, err := s.storeDir()
	if err != nil {
		return nil, err
	}
	l, err := s.openForEdit(store, req.Machine, req.Revision)
	if err != nil {
		return nil, err
	}
	edit := newLayerEdit(l)
	if req.Content != nil {
		edit.config = *req.Content
	} else if edit.config, err = editConfig(l.Content, req.Ops); err != nil {
		return nil, err
	}
	if err := s.writeLayers(store, "修改 Git 档案: "+layerLabel(req.Machine), edit); err != nil {
		return nil, err
	}
	return s.State()
}

// SaveFileRequest writes or deletes one attached file.
type SaveFileRequest struct {
	Machine  string `json:"machine"`
	Revision string `json:"revision"`
	Name     string `json:"name"`
	Content  string `json:"content"`
	Remove   bool   `json:"remove,omitempty"`
}

// SaveFile edits an attached file of a layer.
func (s *Service) SaveFile(req SaveFileRequest) (*State, error) {
	store, err := s.storeDir()
	if err != nil {
		return nil, err
	}
	l, err := s.openForEdit(store, req.Machine, req.Revision)
	if err != nil {
		return nil, err
	}
	edit := newLayerEdit(l)
	if req.Remove {
		f, ok := l.file(req.Name)
		if !ok {
			return nil, fmt.Errorf("没有这个附属文件: %q", req.Name)
		}
		if len(f.UsedBy) > 0 {
			return nil, fmt.Errorf("%s 仍被 %s 使用，请先删除对应设置", req.Name, strings.Join(f.UsedBy, "、"))
		}
		edit.remove = []string{req.Name}
	} else {
		edit.files[req.Name] = req.Content
	}
	if err := s.writeLayers(store, "修改 Git 档案附属文件: "+req.Name, edit); err != nil {
		return nil, err
	}
	return s.State()
}

// MoveRequest moves one setting, with its attached files, between the shared and a machine layer.
type MoveRequest struct {
	From         string `json:"from"`
	FromRevision string `json:"from_revision"`
	To           string `json:"to"`
	ToRevision   string `json:"to_revision"`
	Section      string `json:"section"`
	Subsection   string `json:"subsection,omitempty"`
	Key          string `json:"key"`
}

// Move relocates a setting; an existing value of the same key in the destination is replaced.
func (s *Service) Move(req MoveRequest) (*State, error) {
	if req.From == req.To {
		return nil, errors.New("来源和目标相同")
	}
	store, err := s.storeDir()
	if err != nil {
		return nil, err
	}
	from, err := s.openForEdit(store, req.From, req.FromRevision)
	if err != nil {
		return nil, err
	}
	to, err := s.openForEdit(store, req.To, req.ToRevision)
	if err != nil {
		return nil, err
	}
	id := settingID(req.Section, req.Subsection, req.Key)
	item, ok := settingsByID(from.Entries)[id]
	if !ok {
		return nil, fmt.Errorf("没有找到设置 %s", id)
	}
	src, dst := newLayerEdit(from), newLayerEdit(to)
	if src.config, err = editConfig(from.Content, []gitcfg.ConfigOp{item.op("delete")}); err != nil {
		return nil, err
	}
	if dst.config, err = editConfig(to.Content, []gitcfg.ConfigOp{item.op("replace_all")}); err != nil {
		return nil, err
	}
	names, _ := referencedFiles(strings.Join(item.Values, "\n"), from.lookup)
	for _, name := range names {
		f, _ := from.file(name)
		if existing, ok := to.file(name); ok && existing.Content != f.Content && !slices.Equal(existing.UsedBy, []string{id}) {
			return nil, fmt.Errorf("%s 里已有内容不同的同名附属文件 %s，请先改名", layerLabel(req.To), name)
		}
		dst.files[name] = f.Content
		if !slices.ContainsFunc(f.UsedBy, func(u string) bool { return u != id }) {
			src.remove = append(src.remove, name)
		}
	}
	if err := s.writeLayers(store, fmt.Sprintf("移动 Git 档案设置 %s 到 %s", id, layerLabel(req.To)), dst, src); err != nil {
		return nil, err
	}
	return s.State()
}

func (s *Service) checkNameFree(store, name, except string) error {
	names, err := s.machineNames(store)
	if err != nil {
		return err
	}
	for _, n := range names {
		// macOS and Dropbox treat names that differ only in case as the same folder.
		if n != except && strings.EqualFold(n, name) {
			return fmt.Errorf("%w: %s", ErrExists, n)
		}
	}
	return nil
}

// CreateMachineRequest adds a machine layer, empty or copied from another machine.
type CreateMachineRequest struct {
	Name     string `json:"name"`
	CopyFrom string `json:"copy_from,omitempty"`
}

// CreateMachine adds a machine layer.
func (s *Service) CreateMachine(req CreateMachineRequest) (*State, error) {
	name, err := normalizeMachine(req.Name)
	if err != nil {
		return nil, err
	}
	store, err := s.storeDir()
	if err != nil {
		return nil, err
	}
	if err := s.checkNameFree(store, name, ""); err != nil {
		return nil, err
	}
	edit := newLayerEdit(&Layer{Machine: name})
	if req.CopyFrom != "" {
		if _, err := normalizeMachine(req.CopyFrom); err != nil {
			return nil, err
		}
		src, err := s.loadLayer(store, req.CopyFrom)
		if err != nil {
			return nil, err
		}
		edit.config = src.Content
		for _, f := range src.Files {
			edit.files[f.Name] = f.Content
		}
	}
	if err := s.writeLayers(store, "新建 Git 档案: "+name, edit); err != nil {
		return nil, err
	}
	return s.State()
}

// RenameMachineRequest renames a machine layer.
type RenameMachineRequest struct {
	Name    string `json:"name"`
	NewName string `json:"new_name"`
}

// RenameMachine renames a machine layer.
func (s *Service) RenameMachine(req RenameMachineRequest) (*State, error) {
	oldName, err := normalizeMachine(req.Name)
	if err != nil {
		return nil, err
	}
	newName, err := normalizeMachine(req.NewName)
	if err != nil {
		return nil, err
	}
	store, err := s.storeDir()
	if err != nil {
		return nil, err
	}
	if _, err := s.loadLayer(store, oldName); err != nil {
		return nil, err
	}
	if err := s.checkNameFree(store, newName, oldName); err != nil {
		return nil, err
	}
	if newName != oldName {
		if err := os.Rename(layerDir(store, oldName), layerDir(store, newName)); err != nil {
			return nil, fmt.Errorf("改名失败: %w", err)
		}
	}
	return s.State()
}

// DeleteMachine removes a machine layer; its files stay recoverable from the backup history.
func (s *Service) DeleteMachine(name string) (*State, error) {
	name, err := normalizeMachine(name)
	if err != nil {
		return nil, err
	}
	store, err := s.storeDir()
	if err != nil {
		return nil, err
	}
	l, err := s.loadLayer(store, name)
	if err != nil {
		return nil, err
	}
	dir := layerDir(store, name)
	files := []string{filepath.Join(dir, layerFileName)}
	for _, f := range l.Files {
		files = append(files, filepath.Join(dir, "files", f.Name))
	}
	changes := make([]safefs.FileChange, 0, len(files))
	for _, file := range files {
		c, err := s.SafeFS.BuildChange(file, s.Paths.CollapseHome(file), "", 0o600)
		if err != nil {
			return nil, err
		}
		c.Remove = true
		changes = append(changes, c)
	}
	if _, err := s.SafeFS.ApplyChanges("删除 Git 档案: "+name, changes, nil); err != nil {
		return nil, err
	}
	// Only empty folders go away; anything unknown inside is left for the user.
	_ = os.Remove(filepath.Join(dir, "files"))
	_ = os.Remove(dir)
	return s.State()
}
