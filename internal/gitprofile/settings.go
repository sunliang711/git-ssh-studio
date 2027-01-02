package gitprofile

import (
	"errors"
	"fmt"
	"slices"

	"git-ssh-studio/internal/gitcfg"
	"git-ssh-studio/internal/safefs"
)

// LayerSettings holds the edits of one layer. Signing is a whole mode, applied after the single settings.
type LayerSettings struct {
	Machine  string                       `json:"machine"`
	Revision string                       `json:"revision"`
	Ops      []gitcfg.ConfigOp            `json:"ops,omitempty"`
	Signing  *gitcfg.SwitchSigningRequest `json:"signing,omitempty"`
}

// FileSettings edits an attached file: settings of an identity file, or the list of allowed signers.
type FileSettings struct {
	Name    string                       `json:"name"`
	Ops     []gitcfg.ConfigOp            `json:"ops,omitempty"`
	Signing *gitcfg.SwitchSigningRequest `json:"signing,omitempty"`
	Signers *[]gitcfg.AllowedSigner      `json:"signers,omitempty"`
}

// SaveSettingsRequest saves the settings page in one step: the shared layer, optionally one machine, and
// the files they point at.
type SaveSettingsRequest struct {
	Layers []LayerSettings `json:"layers"`
	Files  []FileSettings  `json:"files,omitempty"`
	DryRun bool            `json:"dry_run"`
}

func (s *Service) editSettings(content string, ops []gitcfg.ConfigOp, signing *gitcfg.SwitchSigningRequest) (string, error) {
	if signing != nil {
		more, err := gitcfg.SigningOps(*signing, s.Paths.OnePasswordSignBin)
		if err != nil {
			return "", err
		}
		ops = append(slices.Clone(ops), more...)
	}
	if len(ops) == 0 {
		return content, nil
	}
	return editConfig(content, ops)
}

// settingsEdit is one layer while a request is being worked out.
type settingsEdit struct {
	*layerEdit
	// before and after are the attached files the layer points at.
	before, after []string
}

func (e *settingsEdit) has(name string) bool {
	_, ok := e.layer.file(name)
	return ok
}

// SaveSettings previews or writes edits of several layers, and keeps attached files next to the settings
// that use them.
func (s *Service) SaveSettings(req SaveSettingsRequest) (*gitcfg.EditPreviewResponse, error) {
	if len(req.Layers) == 0 || len(req.Layers) > 2 || req.Layers[0].Machine != "" || (len(req.Layers) == 2 && req.Layers[1].Machine == "") {
		return nil, errors.New("一次只能保存公共层和一台机器的设置")
	}
	store, err := s.storeDir()
	if err != nil {
		return nil, err
	}

	edits := make([]*settingsEdit, 0, 2)
	files := make(map[string]string)
	for _, in := range req.Layers {
		l, err := s.openForEdit(store, in.Machine, in.Revision)
		if err != nil {
			return nil, err
		}
		e := &settingsEdit{layerEdit: newLayerEdit(l)}
		if e.config, err = s.editSettings(l.Content, in.Ops, in.Signing); err != nil {
			return nil, err
		}
		// A file of the machine layer replaces a shared one with the same name, as when merging.
		for _, f := range l.Files {
			files[f.Name] = f.Content
		}
		edits = append(edits, e)
	}
	lookup := func(name string) (string, bool) {
		content, ok := files[name]
		return content, ok
	}
	for _, e := range edits {
		e.before, _ = referencedFiles(e.layer.Content, lookup)
	}

	edited := make(map[string]bool)
	for _, f := range req.Files {
		if !validFileName.MatchString(f.Name) {
			return nil, fmt.Errorf("附属文件名只能用字母、数字、点、横线和下划线: %q", f.Name)
		}
		if f.Signers != nil {
			files[f.Name], err = gitcfg.RenderAllowedSigners(*f.Signers)
		} else {
			files[f.Name], err = s.editSettings(files[f.Name], f.Ops, f.Signing)
		}
		if err != nil {
			return nil, err
		}
		edited[f.Name] = true
	}
	for _, e := range edits {
		found, missing := referencedFiles(e.config, lookup)
		e.after = append(found, missing...)
	}
	if err := s.placeFiles(store, edits, files, edited); err != nil {
		return nil, err
	}

	var changed []*layerEdit
	for _, e := range edits {
		if e.config != e.layer.Content || len(e.files) > 0 || len(e.remove) > 0 {
			changed = append(changed, e.layerEdit)
		}
	}
	res := &gitcfg.EditPreviewResponse{DryRun: req.DryRun, HasDiff: len(changed) > 0, Changes: []safefs.FileChange{}}
	if !res.HasDiff {
		return res, nil
	}
	if res.Changes, err = s.buildChanges(store, changed...); err != nil {
		return nil, err
	}
	if req.DryRun {
		return res, nil
	}
	rec, err := s.SafeFS.ApplyChanges("修改 Git 档案: "+layerLabel(req.Layers[len(req.Layers)-1].Machine), res.Changes, nil)
	if err != nil {
		return nil, err
	}
	if rec != nil {
		res.BackupID = rec.ID
	}
	return res, nil
}

// placeFiles decides which layer stores each file. A machine may point at a shared file, but the shared
// layer must never depend on a file that only one machine has.
func (s *Service) placeFiles(store string, edits []*settingsEdit, files map[string]string, edited map[string]bool) error {
	shared := edits[0]
	for _, name := range shared.after {
		if !shared.has(name) {
			shared.files[name] = files[name]
		}
	}
	if len(edits) == 2 {
		machine := edits[1]
		for _, name := range machine.after {
			movedHere := slices.Contains(shared.before, name) && !slices.Contains(shared.after, name)
			if !machine.has(name) && (movedHere || !shared.has(name) && !slices.Contains(shared.after, name)) {
				machine.files[name] = files[name]
			}
		}
		if err := s.dropMovedFiles(store, shared, machine, files); err != nil {
			return err
		}
	}
	// An edit goes to the copy in effect, which is the machine's own one when both layers have it.
	for name := range edited {
		for _, e := range slices.Backward(edits) {
			_, added := e.files[name]
			if added || e.has(name) && !slices.Contains(e.remove, name) {
				e.files[name] = files[name]
				break
			}
		}
	}
	return nil
}

// dropMovedFiles removes files whose setting moved to the other layer.
func (s *Service) dropMovedFiles(store string, shared, machine *settingsEdit, files map[string]string) error {
	moved := func(from, to *settingsEdit, name string) bool {
		return from.has(name) && !slices.Contains(from.after, name) && slices.Contains(to.after, name)
	}
	for _, name := range machine.before {
		if moved(machine, shared, name) {
			shared.files[name] = files[name]
			machine.remove = append(machine.remove, name)
		}
	}
	for _, name := range shared.before {
		if !moved(shared, machine, name) {
			continue
		}
		user, err := s.machineUsingShared(store, name, machine.layer.Machine)
		if err != nil {
			return err
		}
		if user == "" {
			shared.remove = append(shared.remove, name)
		}
	}
	return nil
}

// machineUsingShared finds a machine whose settings point at a file that only the shared layer has.
func (s *Service) machineUsingShared(store, file, except string) (string, error) {
	names, err := s.machineNames(store)
	if err != nil {
		return "", err
	}
	for _, name := range names {
		if name == except {
			continue
		}
		l, err := s.loadLayer(store, name)
		if err != nil {
			return "", err
		}
		if _, own := l.file(file); own {
			continue
		}
		found, missing := referencedFiles(l.Content, l.lookup)
		if slices.Contains(append(found, missing...), file) {
			return name, nil
		}
	}
	return "", nil
}
