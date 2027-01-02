package gitprofile

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"slices"
	"strings"

	"git-ssh-studio/internal/localsettings"
	"git-ssh-studio/internal/sshcfg"
)

// Target statuses: how the stored profile compares with what the computer has.
const (
	targetNever    = "never"
	targetCurrent  = "current"
	targetOutdated = "outdated"
	// targetUnlinked means the profile is installed but ~/.gitconfig no longer includes it.
	targetUnlinked = "unlinked"
)

// MachineTarget is the computer a machine layer is installed on. Every computer remembers its own
// targets: the one called "macmini" here is "this computer" when seen from itself, so they must not
// travel with the synced profiles.
type MachineTarget struct {
	// Alias is the SSH host, empty for this computer.
	Alias  string `json:"alias"`
	Status string `json:"status"`
}

// SetTargetRequest tells which computer a machine stands for; an empty Alias means this computer.
type SetTargetRequest struct {
	Machine string `json:"machine"`
	Alias   string `json:"alias"`
}

func validTarget(alias string) (string, error) {
	if alias = strings.TrimSpace(alias); alias == "" {
		return "", nil
	}
	return sshcfg.ValidateAlias(alias)
}

// SetTarget links a machine to a computer. A computer has one profile, so another machine linked to it
// loses the link.
func (s *Service) SetTarget(req SetTargetRequest) (*State, error) {
	machine, err := normalizeMachine(req.Machine)
	if err != nil {
		return nil, err
	}
	alias, err := validTarget(req.Alias)
	if err != nil {
		return nil, err
	}
	store, err := s.storeDir()
	if err != nil {
		return nil, err
	}
	if _, err := s.loadLayer(store, machine); err != nil {
		return nil, err
	}
	err = s.updateTargets(func(targets map[string]localsettings.GitTarget) { linkTarget(targets, machine, alias) })
	if err != nil {
		return nil, err
	}
	return s.State()
}

func linkTarget(targets map[string]localsettings.GitTarget, machine, alias string) {
	if old, ok := targets[machine]; ok && old.Alias == alias {
		return
	}
	for name, t := range targets {
		if t.Alias == alias {
			delete(targets, name)
		}
	}
	targets[machine] = localsettings.GitTarget{Alias: alias}
}

// adoptLocal links a machine to this computer unless either already has a link. Settings imported from
// here belong to this computer.
func (s *Service) adoptLocal(store, machine string) error {
	names, err := s.machineNames(store)
	if err != nil {
		return err
	}
	targets, err := s.targetsFor(names)
	if err != nil {
		return err
	}
	if _, linked := targets[machine]; linked {
		return nil
	}
	for _, t := range targets {
		if t.Alias == "" {
			return nil
		}
	}
	return s.updateTargets(func(all map[string]localsettings.GitTarget) { linkTarget(all, machine, "") })
}

// FollowRename points the machine linked to one of the old SSH names at the new name, and returns the
// machine. It stays the same computer, so what was applied there is still known. A name that already
// belongs to another machine is not taken away from it.
func (s *Service) FollowRename(from []string, to string, dryRun bool) (string, error) {
	settings, err := localsettings.Load(s.Paths)
	if err != nil {
		return "", err
	}
	machine := renamedMachine(settings.GitTargets, from, to)
	if machine == "" || dryRun {
		return machine, nil
	}
	return machine, s.updateTargets(func(targets map[string]localsettings.GitTarget) {
		if t, ok := targets[machine]; ok && renamedMachine(targets, from, to) == machine {
			t.Alias = to
			targets[machine] = t
		}
	})
}

func renamedMachine(targets map[string]localsettings.GitTarget, from []string, to string) string {
	found := ""
	for name, t := range targets {
		if t.Alias == to {
			return ""
		}
		if slices.Contains(from, t.Alias) && (found == "" || name < found) {
			found = name
		}
	}
	return found
}

func (s *Service) updateTargets(edit func(map[string]localsettings.GitTarget)) error {
	s.targetsMu.Lock()
	defer s.targetsMu.Unlock()
	settings, err := localsettings.Load(s.Paths)
	if err != nil {
		return err
	}
	if settings.GitTargets == nil {
		settings.GitTargets = make(map[string]localsettings.GitTarget)
	}
	edit(settings.GitTargets)
	return localsettings.Save(s.Paths, settings)
}

// targetsFor returns the targets of the given machines. Without a choice for this computer, the machine
// whose profile is installed here is taken to be it.
func (s *Service) targetsFor(names []string) (map[string]localsettings.GitTarget, error) {
	settings, err := localsettings.Load(s.Paths)
	if err != nil {
		return nil, err
	}
	out := make(map[string]localsettings.GitTarget)
	hasLocal := false
	for _, name := range names {
		if t, ok := settings.GitTargets[name]; ok {
			out[name] = t
			hasLocal = hasLocal || t.Alias == ""
		}
	}
	if _, installed, ok := s.installedProfile(); ok && !hasLocal && slices.Contains(names, installed) {
		if _, chosen := out[installed]; !chosen {
			out[installed] = localsettings.GitTarget{}
		}
	}
	return out, nil
}

// aliasOf returns where a machine's profile goes: an SSH alias, or empty for this computer.
func (s *Service) aliasOf(machine string) (string, error) {
	store, err := s.storeDir()
	if err != nil {
		return "", err
	}
	names, err := s.machineNames(store)
	if err != nil {
		return "", err
	}
	targets, err := s.targetsFor(names)
	if err != nil {
		return "", err
	}
	t, ok := targets[machine]
	if !ok {
		return "", fmt.Errorf("还没选 %s 是哪台机器，请先选本机或 SSH 主机", machine)
	}
	return validTarget(t.Alias)
}

func (s *Service) fillTargets(store string, st *State) error {
	names := make([]string, 0, len(st.Machines))
	for _, m := range st.Machines {
		names = append(names, m.Machine)
	}
	targets, err := s.targetsFor(names)
	if err != nil {
		return err
	}
	for i, m := range st.Machines {
		t, ok := targets[m.Machine]
		if !ok {
			continue
		}
		status := localTargetStatus(st.Local, m.Machine)
		if t.Alias != "" {
			status = s.remoteTargetStatus(store, m.Machine, t.Applied)
		}
		st.Machines[i].Target = &MachineTarget{Alias: t.Alias, Status: status}
	}
	return nil
}

func localTargetStatus(local LocalStatus, machine string) string {
	switch {
	case !local.Installed:
		return targetNever
	case !local.Linked:
		return targetUnlinked
	case local.Machine != machine || !local.UpToDate:
		return targetOutdated
	}
	return targetCurrent
}

// remoteTargetStatus goes by what was last installed from here, so that opening the page needs no SSH.
func (s *Service) remoteTargetStatus(store, machine, applied string) string {
	if applied == "" {
		return targetNever
	}
	if b, err := s.buildBundle(store, machine); err != nil || b.fingerprint() != applied {
		return targetOutdated
	}
	return targetCurrent
}

func (b *bundle) fingerprint() string {
	h := sha256.New()
	fmt.Fprintf(h, "%d\x00%s", len(b.Config), b.Config)
	for _, name := range b.fileNames() {
		fmt.Fprintf(h, "%s\x00%d\x00%s", name, len(b.Files[name]), b.Files[name])
	}
	return hex.EncodeToString(h.Sum(nil))[:24]
}

// rememberApplied records that an SSH host has this exact profile. The profile is already in place, so a
// failure here only costs the status and becomes a warning.
func (s *Service) rememberApplied(b *bundle, alias string, res *ApplyResult) {
	if alias == "" {
		return
	}
	err := s.updateTargets(func(targets map[string]localsettings.GitTarget) {
		if t, ok := targets[b.Machine]; ok && t.Alias == alias {
			t.Applied = b.fingerprint()
			targets[b.Machine] = t
		}
	})
	if err != nil {
		res.Warnings = append(res.Warnings, "没能记住这次应用，页面会继续显示待应用："+err.Error())
	}
}
