package gitprofile

import (
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"ops-studio/internal/gitcfg"
)

const ignoreRef = fileRefPrefix + "gitignore_global"

func setOp(section, subsection, key, value string) gitcfg.ConfigOp {
	return gitcfg.ConfigOp{Action: "set", Section: section, Subsection: subsection, Key: key, Value: value}
}

func delOp(section, subsection, key string) gitcfg.ConfigOp {
	return gitcfg.ConfigOp{Action: "delete", Section: section, Subsection: subsection, Key: key}
}

// save writes ops to the shared layer and the only machine, and returns the new state.
func save(t *testing.T, s *Service, common, machine []gitcfg.ConfigOp, files ...FileSettings) *State {
	t.Helper()
	st := must(s.State())(t)
	m := st.Machines[0]
	must(s.SaveSettings(SaveSettingsRequest{Files: files, Layers: []LayerSettings{
		{Revision: st.Common.Revision, Ops: common},
		{Machine: m.Machine, Revision: m.Revision, Ops: machine},
	}}))(t)
	return must(s.State())(t)
}

func fileNames(l Layer) []string {
	names := []string{}
	for _, f := range l.Files {
		names = append(names, f.Name)
	}
	return names
}

func imported(t *testing.T) *Service {
	t.Helper()
	s := newService(t)
	sampleHome(t, s)
	importAll(t, s, "mac")
	return s
}

func TestSettingsPreviewWritesNothing(t *testing.T) {
	s := imported(t)
	st := must(s.State())(t)
	req := SaveSettingsRequest{DryRun: true, Layers: []LayerSettings{{Revision: st.Common.Revision, Ops: []gitcfg.ConfigOp{setOp("core", "", "editor", "nvim")}}}}
	res := must(s.SaveSettings(req))(t)
	if !res.HasDiff || len(res.Changes) != 1 || !strings.Contains(res.Changes[0].Diff, "nvim") {
		t.Fatalf("unexpected preview: %+v", res)
	}
	if after := must(s.State())(t); after.Common.Revision != st.Common.Revision {
		t.Error("a preview must not change the profile")
	}
	req.Layers[0].Ops = nil
	if res = must(s.SaveSettings(req))(t); res.HasDiff || res.Changes == nil {
		t.Errorf("nothing to save: %+v", res)
	}
}

func TestAttachedFileFollowsItsSetting(t *testing.T) {
	s := imported(t)
	del, set := delOp("core", "", "excludesfile"), setOp("core", "", "excludesfile", ignoreRef)

	st := save(t, s, []gitcfg.ConfigOp{del}, []gitcfg.ConfigOp{set})
	if got := fileNames(st.Machines[0]); len(st.Common.Files) != 0 || !slices.Contains(got, "gitignore_global") {
		t.Fatalf("moving to the machine: common %v, machine %v", fileNames(st.Common), got)
	}
	st = save(t, s, []gitcfg.ConfigOp{set}, []gitcfg.ConfigOp{del})
	if f, ok := st.Common.file("gitignore_global"); !ok || f.Content != ".DS_Store\n" || slices.Contains(fileNames(st.Machines[0]), "gitignore_global") {
		t.Fatalf("moving back: common %v, machine %v", fileNames(st.Common), fileNames(st.Machines[0]))
	}
	// A machine may reuse the shared file without getting its own copy.
	st = save(t, s, nil, []gitcfg.ConfigOp{set})
	if slices.Contains(fileNames(st.Machines[0]), "gitignore_global") {
		t.Error("a shared file must not be duplicated")
	}
	// Deleting a setting keeps its file, so that a slip is easy to undo.
	st = save(t, s, []gitcfg.ConfigOp{del}, []gitcfg.ConfigOp{del})
	if len(st.Common.Files) != 1 {
		t.Error("deleting a setting must keep the file")
	}
}

func TestSharedFileStaysWhileAnotherMachineNeedsIt(t *testing.T) {
	s := imported(t)
	st := must(s.CreateMachine(CreateMachineRequest{Name: "other"}))(t)
	if _, err := s.SaveLayer(SaveLayerRequest{Machine: "other", Revision: st.Machines[1].Revision, Content: "[core]\n\texcludesfile = " + ignoreRef + "\n"}); err != nil {
		t.Fatal(err)
	}
	st = save(t, s, []gitcfg.ConfigOp{delOp("core", "", "excludesfile")}, []gitcfg.ConfigOp{setOp("core", "", "excludesfile", ignoreRef)})
	if len(st.Common.Files) != 1 {
		t.Fatal("the file is still used by another machine")
	}
	if _, err := s.SaveFile(SaveFileRequest{Revision: st.Common.Revision, Name: "gitignore_global", Remove: true}); err == nil {
		t.Error("deleting a file another machine uses must be refused")
	}
}

func TestIdentityFilesAndSigners(t *testing.T) {
	s := imported(t)
	signers := []gitcfg.AllowedSigner{{Principal: "me@home.test", KeyType: "ssh-ed25519", PublicKey: "AAAA", Comment: "mac"}}
	st := save(t, s,
		[]gitcfg.ConfigOp{setOp("gpg", "ssh", "allowedSignersFile", fileRefPrefix+"allowed_signers")},
		[]gitcfg.ConfigOp{setOp("includeIf", "gitdir:~/oss/", "path", fileRefPrefix+"oss.identity.gitconfig")},
		FileSettings{Name: "oss.identity.gitconfig", Ops: []gitcfg.ConfigOp{setOp("user", "", "email", "me@oss.test")}},
		FileSettings{Name: "gitconfig-work.gitconfig", Ops: []gitcfg.ConfigOp{setOp("user", "", "name", "Worker")},
			Signing: &gitcfg.SwitchSigningRequest{Mode: "local", SigningKey: "~/.ssh/work"}},
		FileSettings{Name: "allowed_signers", Signers: &signers},
	)
	if f, _ := st.Common.file("allowed_signers"); f.Content != "me@home.test ssh-ed25519 AAAA mac\n" || !slices.Equal(f.Signers, signers) {
		t.Errorf("signers not stored with the shared setting: %+v", f)
	}
	oss, _ := st.Machines[0].file("oss.identity.gitconfig")
	if got := settingsByID(oss.Entries)["user.email"].Values; !slices.Equal(got, []string{"me@oss.test"}) {
		t.Errorf("new identity: %q", oss.Content)
	}
	work, _ := st.Machines[0].file("gitconfig-work.gitconfig")
	got := settingsByID(work.Entries)
	for id, want := range map[string]string{"user.email": "me@work.test", "user.name": "Worker", "commit.gpgsign": "true", "gpg.format": "ssh", "user.signingkey": "~/.ssh/work"} {
		if !slices.Equal(got[id].Values, []string{want}) {
			t.Errorf("%s = %q, want %q", id, got[id].Values, want)
		}
	}
}

func TestNewReferenceCreatesAnEmptyFileAndSecretsAreRefused(t *testing.T) {
	s := imported(t)
	st := save(t, s, []gitcfg.ConfigOp{setOp("commit", "", "template", fileRefPrefix+"message.txt")}, nil)
	if f, ok := st.Common.file("message.txt"); !ok || f.Content != "" {
		t.Errorf("missing file must be created empty: %+v", f)
	}
	for _, req := range []SaveSettingsRequest{
		{Layers: []LayerSettings{{Revision: st.Common.Revision, Ops: []gitcfg.ConfigOp{setOp("http", "", "proxy", "http://a:b@c.test")}}}},
		{Layers: []LayerSettings{{Revision: st.Common.Revision}}, Files: []FileSettings{{Name: "../evil"}}},
		{Layers: []LayerSettings{{Revision: "old"}}},
		{},
	} {
		if _, err := s.SaveSettings(req); err == nil {
			t.Errorf("must be refused: %+v", req)
		}
	}
}

func TestRemoteConditionsKeepTheSettingsAfterThem(t *testing.T) {
	s := imported(t)
	ref := fileRefPrefix + "work.identity.gitconfig"
	https, ssh := "hasconfig:remote.*.url:https://git.test/**", "hasconfig:remote.*.url:git@git.test:*/**"
	save(t, s, []gitcfg.ConfigOp{setOp("includeIf", https, "path", ref), setOp("includeIf", ssh, "path", ref)}, nil)
	st := save(t, s, []gitcfg.ConfigOp{setOp("user", "", "name", "After")}, nil)
	got := settingsByID(st.Common.Entries)
	for _, id := range []string{"includeif." + https + ".path", "includeif." + ssh + ".path"} {
		if !slices.Equal(got[id].Values, []string{ref}) {
			t.Errorf("%s was lost: %v", id, got[id].Values)
		}
	}
	applyTo(t, s, "mac", "")
	if installed := read(t, filepath.Join(s.Paths.HomeDir, s.layout().config())); !strings.Contains(installed, ssh) {
		t.Errorf("the installed profile lost a condition:\n%s", installed)
	}
}
