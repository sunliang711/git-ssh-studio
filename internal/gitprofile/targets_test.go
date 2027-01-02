package gitprofile

import (
	"context"
	"strings"
	"testing"

	"git-ssh-studio/internal/gitcfg"
	"git-ssh-studio/internal/localsettings"
)

// targetsOf summarises the links as "machine=alias:status".
func targetsOf(t *testing.T, s *Service) string {
	t.Helper()
	var out []string
	for _, m := range must(s.State())(t).Machines {
		text := m.Machine + "=none"
		if m.Target != nil {
			text = m.Machine + "=" + m.Target.Alias + ":" + m.Target.Status
		}
		out = append(out, text)
	}
	return strings.Join(out, " ")
}

func wantTargets(t *testing.T, s *Service, want string) {
	t.Helper()
	if got := targetsOf(t, s); got != want {
		t.Errorf("targets: got %q, want %q", got, want)
	}
}

func TestEachMachineGoesToItsOwnComputer(t *testing.T) {
	s := imported(t) // importing from this computer links "mac" to it
	box := t.TempDir()
	remoteTo(s, "sh", box)
	wantTargets(t, s, "mac=:never")

	must(s.CreateMachine(CreateMachineRequest{Name: "server"}))(t)
	if _, err := s.Apply(context.Background(), ApplyRequest{Machine: "server", DryRun: true}); err == nil {
		t.Error("a machine without a computer must not be applied")
	}
	alias := "box"
	must(s.CreateMachine(CreateMachineRequest{Name: "vps", Alias: &alias}))(t)
	wantTargets(t, s, "mac=:never server=none vps=box:never")

	applyTo(t, s, "mac", "")
	applyTo(t, s, "vps", "box")
	wantTargets(t, s, "mac=:current server=none vps=box:current")
	if got := effective(t, box, box, "user.name"); got != "Demo" {
		t.Errorf("a machine without own settings must get the shared ones, got user.name %q", got)
	}

	// Editing the shared layer affects everybody, a machine layer only itself.
	st := must(s.State())(t)
	edit := func(machine, revision string) {
		t.Helper()
		layers := []LayerSettings{{Revision: st.Common.Revision}}
		ops := []gitcfg.ConfigOp{setOp("core", "", "editor", "nano")}
		if machine == "" {
			layers[0].Ops = ops
		} else {
			layers = append(layers, LayerSettings{Machine: machine, Revision: revision, Ops: ops})
		}
		must(s.SaveSettings(SaveSettingsRequest{Layers: layers}))(t)
	}
	edit("vps", st.Machines[2].Revision)
	wantTargets(t, s, "mac=:current server=none vps=box:outdated")
	edit("", "")
	wantTargets(t, s, "mac=:outdated server=none vps=box:outdated")
	applyTo(t, s, "vps", "box")
	wantTargets(t, s, "mac=:outdated server=none vps=box:current")
}

func TestTargetsFollowRenameDeleteAndTakeover(t *testing.T) {
	s := imported(t)
	must(s.RenameMachine(RenameMachineRequest{Name: "mac", NewName: "laptop"}))(t)
	wantTargets(t, s, "laptop=:never")
	must(s.CreateMachine(CreateMachineRequest{Name: "new"}))(t)
	must(s.SetTarget(SetTargetRequest{Machine: "new"}))(t)
	wantTargets(t, s, "laptop=none new=:never")
	must(s.DeleteMachine("new"))(t)
	must(s.CreateMachine(CreateMachineRequest{Name: "new"}))(t)
	wantTargets(t, s, "laptop=none new=none")
}

func TestInstalledProfileLinksThisComputerWithoutAChoice(t *testing.T) {
	s := imported(t)
	applyTo(t, s, "mac", "")
	if err := s.updateTargets(func(all map[string]localsettings.GitTarget) { clear(all) }); err != nil {
		t.Fatal(err)
	}
	wantTargets(t, s, "mac=:current")
}

func TestTargetFollowsRenamedSSHHost(t *testing.T) {
	s := imported(t)
	box := t.TempDir()
	remoteTo(s, "sh", box)
	for _, alias := range []string{"box", "other"} {
		must(s.CreateMachine(CreateMachineRequest{Name: "m-" + alias, Alias: &alias}))(t)
	}
	applyTo(t, s, "m-box", "box")

	if m := must(s.FollowRename([]string{"box"}, "server", true))(t); m != "m-box" {
		t.Errorf("preview names %q", m)
	}
	wantTargets(t, s, "m-box=box:current m-other=other:never mac=:never")
	must(s.FollowRename([]string{"box"}, "server", false))(t)
	// It is the same computer, so what was applied there still counts.
	wantTargets(t, s, "m-box=server:current m-other=other:never mac=:never")

	if m := must(s.FollowRename([]string{"server"}, "other", false))(t); m != "" {
		t.Errorf("must not take the name from another machine, moved %q", m)
	}
	wantTargets(t, s, "m-box=server:current m-other=other:never mac=:never")
}
