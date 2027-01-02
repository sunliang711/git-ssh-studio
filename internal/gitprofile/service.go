// Package gitprofile keeps portable Git settings in layers (one shared, one per machine) and installs
// them on this or other computers as a managed file that ~/.gitconfig includes.
package gitprofile

import (
	"errors"
	"path"
	"sync"

	"git-ssh-studio/internal/gitcfg"
	"git-ssh-studio/internal/paths"
	"git-ssh-studio/internal/safefs"
)

// Install locations on every target computer, relative to its home directory.
const (
	mainConfigRel  = ".gitconfig"
	managedDirRel  = ".config/gsctl/git"
	managedFileRel = managedDirRel + "/profile.gitconfig"
	managedFiles   = managedDirRel + "/files"
	backupDirRel   = ".local/state/gsctl/backups"

	// fileRefPrefix is how settings inside a profile point at an attached file. The same path is
	// valid on every computer, so profile files stay plain Git config that also works without gsctl.
	fileRefPrefix = "~/" + managedFiles + "/"

	maxFileBytes = 256 << 10
)

var (
	// ErrNotFound is returned when a machine layer does not exist.
	ErrNotFound = errors.New("未找到这台机器的档案")
	// ErrExists is returned when a machine name is already taken.
	ErrExists = errors.New("已存在同名的机器档案")
	// ErrChanged is returned when the data on disk differs from what the user was looking at.
	ErrChanged = errors.New("内容刚刚发生了变化，请核对后重试")
)

// Service manages profile layers and applies them to local or SSH targets.
type Service struct {
	Paths  *paths.Paths
	SafeFS *safefs.Manager

	// targetsMu serialises changes to the remembered targets.
	targetsMu sync.Mutex

	// remote overrides how scripts reach an SSH host in tests.
	remote func(alias string) scriptRunner
}

// LayerFile is a text file (ignore rules, allowed_signers, an identity file) carried by a layer.
type LayerFile struct {
	Name    string `json:"name"`
	Content string `json:"content"`
	// UsedBy lists the settings that point at the file.
	UsedBy []string `json:"used_by"`
	// Entries holds the settings of an attached Git config, such as a conditional identity.
	Entries []gitcfg.ConfigEntry `json:"entries,omitempty"`
	// Signers holds the parsed lines of an attached allowed_signers file.
	Signers []gitcfg.AllowedSigner `json:"signers,omitempty"`
}

// Layer is one editable set of settings: the shared layer (empty Machine) or a machine's own layer.
type Layer struct {
	Machine     string               `json:"machine"`
	DisplayPath string               `json:"display_path"`
	Content     string               `json:"content"`
	Revision    string               `json:"revision"`
	Entries     []gitcfg.ConfigEntry `json:"entries"`
	Files       []LayerFile          `json:"files"`
	// Target is the computer a machine layer belongs to, unset until the user has chosen it here.
	Target *MachineTarget `json:"target,omitempty"`
	// Problem is set when the file is not valid Git config, for example after a bad manual edit.
	Problem string `json:"problem,omitempty"`
}

func (l *Layer) file(name string) (LayerFile, bool) {
	for _, f := range l.Files {
		if f.Name == name {
			return f, true
		}
	}
	return LayerFile{}, false
}

// LocalStatus tells which profile this computer uses and whether it matches the stored layers.
type LocalStatus struct {
	Installed bool   `json:"installed"`
	Machine   string `json:"machine"`
	UpToDate  bool   `json:"up_to_date"`
	// Linked is false when ~/.gitconfig no longer includes the managed file.
	Linked bool `json:"linked"`
}

// State is everything the profile page needs.
type State struct {
	WorkDir           string  `json:"work_dir"`
	ConfiguredWorkDir string  `json:"configured_work_dir,omitempty"`
	DisplayWorkDir    string  `json:"display_work_dir"`
	DefaultWorkDir    string  `json:"default_work_dir"`
	IsCustomWorkDir   bool    `json:"is_custom_work_dir"`
	Common            Layer   `json:"common"`
	Machines          []Layer `json:"machines"`
	// SuggestedName is a machine name derived from this computer's host name.
	SuggestedName string      `json:"suggested_name"`
	SyncConflicts []string    `json:"sync_conflicts"`
	Local         LocalStatus `json:"local"`
}

func managedFilePath(name string) string {
	return path.Join(managedFiles, name)
}
