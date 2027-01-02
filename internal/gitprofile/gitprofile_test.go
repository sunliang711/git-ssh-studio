package gitprofile

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"ops-studio/internal/gitcfg"
	"ops-studio/internal/localsettings"
	"ops-studio/internal/paths"
	"ops-studio/internal/remote"
	"ops-studio/internal/safefs"
)

func newService(t *testing.T) *Service {
	t.Helper()
	home, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	p, err := paths.Discover(home)
	if err != nil {
		t.Fatal(err)
	}
	return &Service{Paths: p, SafeFS: &safefs.Manager{BackupDir: p.BackupDir, IsSensitivePath: p.IsSensitivePath}}
}

func write(t *testing.T, file, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
}

func read(t *testing.T, file string) string {
	t.Helper()
	raw, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

// must fails the test on error, so that setup calls stay on one line.
func must[T any](v T, err error) func(t *testing.T) T {
	return func(t *testing.T) T {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
}

// effective asks git which value wins for a target home, optionally inside a repository.
func effective(t *testing.T, home, dir, key string) string {
	t.Helper()
	cmd := exec.Command("git", "config", "--get", key)
	cmd.Dir = dir
	cmd.Env = gitEnv(home)
	out, _ := cmd.Output()
	return strings.TrimSpace(string(out))
}

func initRepo(t *testing.T, dir string) string {
	t.Helper()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command("git", "init", "-q", dir)
	cmd.Env = gitEnv(t.TempDir())
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git init: %s", out)
	}
	return dir
}

// remoteTo makes every SSH alias reach the given home directory on this computer.
func remoteTo(s *Service, shell, home string) {
	s.remote = func(string) remote.Runner {
		return func(ctx context.Context, script string) (string, error) {
			cmd := exec.CommandContext(ctx, shell, "-s")
			cmd.Env = gitEnv(home)
			out, err := remote.Run(cmd, script)
			return "Welcome to the box\n" + out, err
		}
	}
}

func importAll(t *testing.T, s *Service, machine string) *State {
	t.Helper()
	pre := must(s.PreviewImport(machine))(t)
	choices := make(map[string]string)
	for _, it := range pre.Items {
		choices[it.ID] = it.Suggested
	}
	return must(s.Import(ImportRequest{Machine: machine, Choices: choices}))(t)
}

func sampleHome(t *testing.T, s *Service) {
	t.Helper()
	home := s.Paths.HomeDir
	write(t, s.Paths.GitConfig, `[user]
	name = Demo
	email = me@home.test
[core]
	editor = vi
	excludesFile = ~/.gitignore_global
[alias]
	tree = log --graph --pretty=\"%h %s\"
[pull]
	rebase = true
[http]
	proxy = http://joe:hunter2@proxy.test:8080
[includeIf "gitdir:~/work/"]
	path = .gitconfig-work
[include]
	path = ~/.extra
`)
	write(t, filepath.Join(home, ".gitignore_global"), ".DS_Store\n")
	write(t, filepath.Join(home, ".gitconfig-work"), "[user]\n\temail = me@work.test\n")
	write(t, filepath.Join(home, ".extra"), "[push]\n\tdefault = simple\n")
}

func TestImportSplitsLayersCarriesFilesAndRefusesSecrets(t *testing.T) {
	s := newService(t)
	sampleHome(t, s)
	pre := must(s.PreviewImport("mac"))(t)
	got := make(map[string]ImportItem)
	for _, it := range pre.Items {
		got[it.ID] = it
	}
	for id, want := range map[string]string{
		"user.name": choiceCommon, "alias.tree": choiceCommon, "push.default": choiceCommon, "core.excludesfile": choiceCommon,
		"user.email": choiceMachine, "includeif.gitdir:~/work/.path": choiceMachine, "http.proxy": choiceSkip,
	} {
		if got[id].Suggested != want {
			t.Errorf("%s: suggested %q, want %q", id, got[id].Suggested, want)
		}
	}
	if raw, _ := json.Marshal(pre); strings.Contains(string(raw), "hunter2") || got["http.proxy"].Blocked == "" {
		t.Error("the proxy password must be blocked and must not reach the page")
	}
	if _, err := s.Import(ImportRequest{Machine: "mac", Choices: map[string]string{"http.proxy": choiceMachine}}); err == nil {
		t.Error("importing a secret must fail")
	}

	st := importAll(t, s, "mac")
	if len(st.Machines) != 1 || len(st.Common.Files) != 1 || len(st.Machines[0].Files) != 1 {
		t.Fatalf("unexpected layers: %+v", st)
	}
	if f := st.Common.Files[0]; f.Name != "gitignore_global" || f.Content != ".DS_Store\n" || !slices.Equal(f.UsedBy, []string{"core.excludesfile"}) {
		t.Errorf("ignore file not carried: %+v", f)
	}
	if v := settingsByID(st.Common.Entries)["alias.tree"].Values; !slices.Equal(v, []string{`log --graph --pretty="%h %s"`}) {
		t.Errorf("alias quoting changed: %q", v)
	}
	// A second import finds nothing new.
	for _, it := range must(s.PreviewImport("mac"))(t).Items {
		if it.Suggested != choiceSkip {
			t.Errorf("%s should be skipped on re-import, got %s", it.ID, it.Suggested)
		}
	}
}

func TestImportOnSecondMachineOnlySuggestsDifferences(t *testing.T) {
	s := newService(t)
	sampleHome(t, s)
	importAll(t, s, "mac")
	write(t, s.Paths.GitConfig, "[alias]\n\ttree = log --graph\n[pull]\n\trebase = true\n")
	got := make(map[string]string)
	for _, it := range must(s.PreviewImport("server"))(t).Items {
		got[it.ID] = it.Suggested
	}
	if got["pull.rebase"] != choiceSkip || got["alias.tree"] != choiceMachine {
		t.Fatalf("unexpected suggestions: %v", got)
	}
}

func TestImportRenamesCollidingFiles(t *testing.T) {
	s := newService(t)
	home := s.Paths.HomeDir
	write(t, filepath.Join(home, "a", "config"), "[user]\n\temail = a@x.test\n")
	write(t, filepath.Join(home, "b", "config"), "[user]\n\temail = b@x.test\n")
	write(t, s.Paths.GitConfig, "[includeIf \"gitdir:~/a/\"]\n\tpath = ~/a/config\n[includeIf \"gitdir:~/b/\"]\n\tpath = ~/b/config\n")
	st := importAll(t, s, "mac")
	var names []string
	for _, f := range st.Machines[0].Files {
		names = append(names, f.Name)
	}
	if !slices.Equal(names, []string{"config-2.gitconfig", "config.gitconfig"}) {
		t.Fatalf("unexpected files: %v", names)
	}
}

func applyTo(t *testing.T, s *Service, machine, alias string, remove ...string) *ApplyResult {
	t.Helper()
	must(s.SetTarget(SetTargetRequest{Machine: machine, Alias: alias}))(t)
	req := ApplyRequest{Machine: machine, RemoveKeys: remove, DryRun: true}
	pre := must(s.Apply(context.Background(), req))(t)
	req.DryRun, req.PlanID = false, pre.PlanID
	return must(s.Apply(context.Background(), req))(t)
}

func TestApplyToSSHHostKeepsExistingSettings(t *testing.T) {
	for _, shell := range []string{"sh", "dash"} {
		if _, err := exec.LookPath(shell); err != nil {
			continue
		}
		t.Run(shell, func(t *testing.T) {
			s := newService(t)
			sampleHome(t, s)
			importAll(t, s, "mac")
			home, _ := filepath.EvalSymlinks(t.TempDir())
			remoteTo(s, shell, home)
			main := filepath.Join(home, ".gitconfig")
			original := "# mine\n[user]\n\temail = root@server.test\n[pull]\n\trebase = true\n"
			write(t, main, original)
			if err := os.Chmod(main, 0o644); err != nil {
				t.Fatal(err)
			}

			must(s.SetTarget(SetTargetRequest{Machine: "mac", Alias: "box"}))(t)
			pre := must(s.Apply(context.Background(), ApplyRequest{Machine: "mac", DryRun: true}))(t)
			if read(t, main) != original {
				t.Fatal("preview must not write")
			}
			kinds := make(map[string]Overlap)
			for _, o := range pre.Overlaps {
				kinds[o.ID] = o
			}
			if kinds["pull.rebase"].Kind != overlapSame || kinds["user.email"].Kind != overlapDifferent || !kinds["user.email"].MasksIdentity {
				t.Fatalf("unexpected overlaps: %+v", pre.Overlaps)
			}

			res := applyTo(t, s, "mac", "box", "pull.rebase")
			if got := effective(t, home, home, "user.email"); got != "root@server.test" {
				t.Errorf("existing value must win, got %q", got)
			}
			if got := effective(t, home, home, "alias.tree"); got != `log --graph --pretty="%h %s"` {
				t.Errorf("profile value missing: %q", got)
			}
			if got := effective(t, home, home, "core.excludesfile"); got != "~/.config/opsctl/git/files/gitignore_global" {
				t.Errorf("unexpected excludesfile: %q", got)
			}
			if text := read(t, main); !strings.Contains(text, "# mine") || strings.Contains(text, "rebase") || !strings.HasPrefix(text, "[include]") {
				t.Errorf("unexpected ~/.gitconfig:\n%s", text)
			}
			if info, _ := os.Stat(main); info.Mode().Perm() != 0o644 {
				t.Errorf("permissions changed to %v", info.Mode().Perm())
			}
			backup := filepath.Join(home, backupDirRel, res.BackupID)
			var rec safefs.BackupRecord
			if err := json.Unmarshal([]byte(read(t, filepath.Join(backup, "manifest.json"))), &rec); err != nil {
				t.Fatal(err)
			}
			last := rec.Files[len(rec.Files)-1]
			if last.Path != main || read(t, filepath.Join(backup, last.SnapshotName)) != original {
				t.Errorf("backup does not hold the original: %+v", last)
			}

			// Per-directory identity works once the masking value is removed.
			applyTo(t, s, "mac", "box", "user.email")
			repo := initRepo(t, filepath.Join(home, "work", "repo"))
			if got := effective(t, home, repo, "user.email"); got != "me@work.test" {
				t.Errorf("work identity not applied: %q", got)
			}
			if got := effective(t, home, home, "user.email"); got != "me@home.test" {
				t.Errorf("default identity not applied: %q", got)
			}
			if again := must(s.Apply(context.Background(), ApplyRequest{Machine: "mac", DryRun: true}))(t); again.HasDiff {
				t.Errorf("second apply should change nothing: %+v", again.Changes)
			}
		})
	}
}

func TestRemoteApplyRollsBackOnFailure(t *testing.T) {
	s := newService(t)
	sampleHome(t, s)
	importAll(t, s, "mac")
	home, _ := filepath.EvalSymlinks(t.TempDir())
	original := "[user]\n\tname = Keep\n"
	write(t, filepath.Join(home, ".gitconfig"), original)
	changes := []safefs.FileChange{
		{Path: filepath.Join(home, s.layout().config()), DisplayPath: "managed", NewContent: "[a]\n\tb = 1\n"},
		{Path: filepath.Join(home, ".gitconfig"), DisplayPath: "~/.gitconfig", ExistsBefore: true, NewContent: "[a]\n\tb = 2\n"},
		// A file where a directory is needed makes the last write fail.
		{Path: filepath.Join(home, ".gitconfig", "x"), DisplayPath: "x", NewContent: "x\n"},
	}
	remoteTo(s, "sh", home)
	_, err := applyRemote(context.Background(), s.runnerFor("box"), "t", home, changes)
	if err == nil || !strings.Contains(err.Error(), "已恢复原样") {
		t.Fatalf("expected a rolled back failure, got %v", err)
	}
	if got := read(t, filepath.Join(home, ".gitconfig")); got != original {
		t.Errorf("original not restored: %q", got)
	}
	if _, err := os.Stat(filepath.Join(home, s.layout().config())); !errors.Is(err, os.ErrNotExist) {
		t.Error("new file must be removed again")
	}
}

func TestApplyLocallyThenStatusAndStaleFiles(t *testing.T) {
	s := newService(t)
	sampleHome(t, s)
	importAll(t, s, "mac")
	// Keep ~/.gitconfig as a link into a dotfiles folder.
	real := filepath.Join(s.Paths.HomeDir, "dotfiles", "gitconfig")
	write(t, real, read(t, s.Paths.GitConfig))
	if err := os.Remove(s.Paths.GitConfig); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(real, s.Paths.GitConfig); err != nil {
		t.Fatal(err)
	}
	res := applyTo(t, s, "mac", "", "core.excludesfile", "pull.rebase")
	if res.BackupID == "" {
		t.Error("local apply must leave a backup")
	}
	if info, _ := os.Lstat(s.Paths.GitConfig); info.Mode()&os.ModeSymlink == 0 {
		t.Error("~/.gitconfig must stay a link")
	}
	st := must(s.State())(t)
	if l := st.Local; !l.Installed || !l.UpToDate || !l.Linked || l.Machine != "mac" {
		t.Fatalf("unexpected status: %+v", l)
	}
	must(s.SaveSettings(SaveSettingsRequest{Layers: []LayerSettings{{Revision: st.Common.Revision, Ops: []gitcfg.ConfigOp{
		{Action: "delete", Section: "core", Key: "excludesfile"},
	}}}}))(t)
	if must(s.State())(t).Local.UpToDate {
		t.Error("editing the profile must mark this computer as outdated")
	}
	applyTo(t, s, "mac", "")
	if _, err := os.Stat(filepath.Join(s.Paths.HomeDir, s.layout().files()+"gitignore_global")); !errors.Is(err, os.ErrNotExist) {
		t.Error("a file the profile no longer uses must be removed")
	}
	// Settings that came from the installed profile are not offered for import again.
	for _, it := range must(s.PreviewImport("mac"))(t).Items {
		if it.ID == "alias.list" {
			t.Errorf("unexpected import item %+v", it)
		}
	}
}

func TestApplyRefusesWhenTargetChangedAfterPreview(t *testing.T) {
	s := newService(t)
	sampleHome(t, s)
	importAll(t, s, "mac")
	req := ApplyRequest{Machine: "mac", DryRun: true}
	pre := must(s.Apply(context.Background(), req))(t)
	write(t, s.Paths.GitConfig, "[user]\n\tname = Changed\n")
	req.DryRun, req.PlanID = false, pre.PlanID
	if _, err := s.Apply(context.Background(), req); !errors.Is(err, ErrChanged) {
		t.Fatalf("expected ErrChanged, got %v", err)
	}
}

func TestMachinePlainSettingDoesNotDefeatSharedIdentity(t *testing.T) {
	s := newService(t)
	home := s.Paths.HomeDir
	store := must(s.storeDir())(t)
	write(t, filepath.Join(store, "common", layerFileName), "[includeIf \"gitdir:~/work/\"]\n\tpath = @files/work.gitconfig\n")
	write(t, filepath.Join(store, "common", "files", "work.gitconfig"), "[user]\n\temail = me@work.test\n")
	write(t, filepath.Join(store, "machines", "mac", layerFileName), "[user]\n\temail = me@home.test\n")
	applyTo(t, s, "mac", "")
	repo := initRepo(t, filepath.Join(home, "work", "repo"))
	if got := effective(t, home, repo, "user.email"); got != "me@work.test" {
		t.Errorf("identity defeated by machine layer: %q", got)
	}
}

func TestEditingGuards(t *testing.T) {
	s := newService(t)
	st := must(s.CreateMachine(CreateMachineRequest{Name: "办公室-mac"}))(t)
	if _, err := s.CreateMachine(CreateMachineRequest{Name: "办公室-MAC"}); !errors.Is(err, ErrExists) {
		t.Errorf("names differing only in case must clash, got %v", err)
	}
	for _, bad := range []string{"", "../x", "a/b", ".hidden", "a b"} {
		if _, err := s.CreateMachine(CreateMachineRequest{Name: bad}); err == nil {
			t.Errorf("machine name %q must be rejected", bad)
		}
	}
	if _, err := s.SaveLayer(SaveLayerRequest{Revision: "stale"}); !errors.Is(err, ErrChanged) {
		t.Errorf("stale revision must be rejected, got %v", err)
	}
	for _, bad := range []string{
		"[user\n", "[http]\n\tproxy = http://a:b@c.test\n", "[url \"https://joe:pw@git.test/\"]\n\tinsteadOf = x\n",
		"[github]\n\ttoken = abc\n", "# http://a:b@c.test\n",
	} {
		if _, err := s.SaveLayer(SaveLayerRequest{Revision: st.Common.Revision, Content: bad}); err == nil {
			t.Errorf("content must be rejected: %q", bad)
		}
	}
	if _, err := s.SaveFile(SaveFileRequest{Revision: st.Common.Revision, Name: "../evil", Content: "x"}); err == nil {
		t.Error("path traversal must be rejected")
	}
	if _, err := editConfig("[user] name = a\n", []gitcfg.ConfigOp{{Action: "delete", Section: "user", Key: "name"}}); err == nil {
		t.Error("one-line sections are not understood by the editor and must be refused")
	}
}

func TestRenameAndDeleteAreRecoverable(t *testing.T) {
	s := newService(t)
	sampleHome(t, s)
	importAll(t, s, "mac")
	st := must(s.RenameMachine(RenameMachineRequest{Name: "mac", NewName: "Mac"}))(t)
	if st.Machines[0].Machine != "Mac" {
		t.Fatalf("case-only rename failed: %+v", st.Machines)
	}
	st = must(s.DeleteMachine("Mac"))(t)
	if len(st.Machines) != 0 {
		t.Fatal("machine still listed")
	}
	backups := must(s.SafeFS.ListBackups())(t)
	if len(backups) == 0 || len(backups[0].Files) != 2 {
		t.Errorf("deleted profile must be in the backups: %+v", backups)
	}
}

func TestWorkDirMigrationAndConflictCopies(t *testing.T) {
	s := newService(t)
	sampleHome(t, s)
	if err := localsettings.Update(s.Paths, func(all *localsettings.Settings) { all.ROSWorkDir = "~/ros" }); err != nil {
		t.Fatal(err)
	}
	importAll(t, s, "mac")
	st := must(s.SetWorkDir(SetWorkDirRequest{WorkDir: "~/Dropbox/git", MigrateExisting: true}))(t)
	if len(st.Machines) != 1 || st.DisplayWorkDir != "~/Dropbox/git" {
		t.Fatalf("profiles not migrated: %+v", st)
	}
	if got, _ := localsettings.Load(s.Paths); got.ROSWorkDir != "~/ros" {
		t.Error("the RouterOS work directory must survive")
	}
	write(t, filepath.Join(s.Paths.HomeDir, "Dropbox/git/git-profiles/common/config (x's conflicted copy).gitconfig"), "")
	if st = must(s.State())(t); len(st.SyncConflicts) != 1 {
		t.Errorf("conflict copy not reported: %v", st.SyncConflicts)
	}
	if _, err := s.SetWorkDir(SetWorkDirRequest{MigrateExisting: true}); err == nil {
		t.Error("migration must not overwrite existing profiles")
	}
}

func TestStateListsAreNeverNull(t *testing.T) {
	s := newService(t)
	raw, _ := json.Marshal(must(s.State())(t))
	pre, _ := json.Marshal(must(s.PreviewImport(""))(t))
	local := ""
	must(s.CreateMachine(CreateMachineRequest{Name: "mac", Alias: &local}))(t)
	res, _ := json.Marshal(must(s.Apply(context.Background(), ApplyRequest{Machine: "mac", DryRun: true}))(t))
	exp, _ := json.Marshal(must(s.Export("mac"))(t))
	for _, body := range [][]byte{raw, pre, res, exp} {
		if strings.Contains(string(body), "null") {
			t.Errorf("null list in %s", body)
		}
	}
}

func TestPortabilityWarnings(t *testing.T) {
	b := &bundle{}
	b.Entries = must(parseConfig(`[user]
	signingkey = ~/.ssh/id_work.pub
[credential]
	helper = osxkeychain
[gpg "ssh"]
	program = /Applications/1Password.app/Contents/MacOS/op-ssh-sign
[gpg]
	format = ssh
[alias]
	x = !/Users/joe/bin/x
	y = !ls ~/home/joe
`))(t)
	snap := &snapshot{OS: "Linux", GitVersion: "2.25.1", Home: "/home/joe", Found: map[string]bool{}}
	all := strings.Join(portabilityWarnings(b, snap), "\n")
	for _, want := range []string{"id_work.pub", "osxkeychain", "op-ssh-sign", "2.34", "/Users/joe"} {
		if !strings.Contains(all, want) {
			t.Errorf("missing warning about %s in:\n%s", want, all)
		}
	}
	if strings.Contains(all, "alias.y") {
		t.Errorf("~/home is not a foreign home directory:\n%s", all)
	}
}

func TestFileReferencesAreReplacedWhenInstalled(t *testing.T) {
	s := newService(t)
	home, store := s.Paths.HomeDir, must(s.storeDir())(t)
	write(t, filepath.Join(store, "common", layerFileName), `[core]
	excludesFile = "@files/ignore"
	sshCommand = ssh -F @files/ssh.conf -i ~/.ssh/id
[url "ssh://git@files/team/"]
	insteadOf = team:
[includeIf "gitdir:~/work/"]
	path = @files/work.gitconfig
`)
	files := filepath.Join(store, "common", "files")
	write(t, filepath.Join(files, "ignore"), "node_modules/@files/pkg\n")
	write(t, filepath.Join(files, "ssh.conf"), "Host *\n")
	write(t, filepath.Join(files, "work.gitconfig"), "[commit]\n\ttemplate = @files/message\n")
	write(t, filepath.Join(files, "message"), "why:\n")
	must(s.CreateMachine(CreateMachineRequest{Name: "mac"}))(t)
	if res := applyTo(t, s, "mac", ""); len(res.Warnings) != 0 {
		t.Errorf("unexpected warnings: %v", res.Warnings)
	}

	dir := "~/" + s.layout().files()
	repo := initRepo(t, filepath.Join(home, "work", "repo"))
	for key, want := range map[string]string{
		"core.excludesfile": dir + "ignore",
		"core.sshcommand":   "ssh -F " + dir + "ssh.conf -i ~/.ssh/id",
		"commit.template":   dir + "message",
		// An address is not a reference.
		"url.ssh://git@files/team/.insteadof": "team:",
	} {
		if got := effective(t, home, repo, key); got != want {
			t.Errorf("%s = %q, want %q", key, got, want)
		}
	}
	if got := read(t, filepath.Join(home, s.layout().files(), "ignore")); got != "node_modules/@files/pkg\n" {
		t.Errorf("unrelated text changed: %q", got)
	}
	if got := read(t, filepath.Join(home, s.layout().files(), "message")); got != "why:\n" {
		t.Errorf("a file used by another attached file must be installed: %q", got)
	}
}

func TestImportTurnsInstalledPathsIntoReferences(t *testing.T) {
	s := imported(t)
	home := s.Paths.HomeDir
	applyTo(t, s, "mac", "")
	// Someone copied settings of the installed profile into ~/.gitconfig.
	write(t, s.Paths.GitConfig,
		"[core]\n\texcludesFile = "+home+"/"+s.layout().files()+"gitignore_global\n\tsshCommand = ssh -F ~/"+s.layout().files()+"ssh.conf\n"+
			"\tattributesFile = ~/"+s.layout().files()+"gone\n")
	got := make(map[string]ImportItem)
	for _, it := range must(s.PreviewImport("mac"))(t).Items {
		got[it.ID] = it
	}
	for id, want := range map[string]string{
		"core.excludesfile": "@files/gitignore_global", "core.sshcommand": "ssh -F @files/ssh.conf", "core.attributesfile": "@files/gone",
	} {
		if last := got[id].Values[len(got[id].Values)-1]; last != want {
			t.Errorf("%s = %q, want %q", id, last, want)
		}
	}
}
