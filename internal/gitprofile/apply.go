package gitprofile

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"strings"
	"time"

	"ops-studio/internal/remote"
	"ops-studio/internal/safefs"
)

// ApplyRequest previews or installs the profile of a machine on the computer that SetTarget chose.
type ApplyRequest struct {
	Machine string `json:"machine"`
	// RemoveKeys lists overlapping settings to delete from the target's ~/.gitconfig.
	RemoveKeys []string `json:"remove_keys"`
	// PlanID must repeat the preview's value when writing.
	PlanID string `json:"plan_id,omitempty"`
	DryRun bool   `json:"dry_run"`
}

// ApplyResult extends the common edit preview with what is special about installing a profile.
type ApplyResult struct {
	DryRun     bool                `json:"dry_run"`
	HasDiff    bool                `json:"has_diff"`
	Changes    []safefs.FileChange `json:"changes"`
	BackupID   string              `json:"backup_id,omitempty"`
	PlanID     string              `json:"plan_id"`
	Overlaps   []Overlap           `json:"overlaps"`
	Warnings   []string            `json:"warnings"`
	Note       string              `json:"note,omitempty"`
	OS         string              `json:"os"`
	GitVersion string              `json:"git_version"`
}

// Apply previews or installs a machine's profile on this computer or its SSH host.
func (s *Service) Apply(ctx context.Context, req ApplyRequest) (*ApplyResult, error) {
	b, err := s.bundleFor(req.Machine)
	if err != nil {
		return nil, err
	}
	alias, err := s.aliasOf(b.Machine)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, targetTimeout)
	defer cancel()
	run := s.runnerFor(alias)
	snap, err := takeSnapshot(ctx, run, b.At, probesFor(b))
	if err != nil {
		return nil, err
	}
	p, err := makePlan(b, snap, req.RemoveKeys)
	if err != nil {
		return nil, err
	}

	res := &ApplyResult{
		DryRun: req.DryRun, PlanID: p.id(), Overlaps: p.Overlaps, Warnings: p.Warnings, Note: p.Note,
		OS: snap.OS, GitVersion: snap.GitVersion, Changes: []safefs.FileChange{},
	}
	for _, f := range p.Files {
		if !f.changed() {
			continue
		}
		res.Changes = append(res.Changes, f.change(snap.Home))
	}
	res.HasDiff = len(res.Changes) > 0
	if !res.HasDiff {
		s.rememberApplied(b, alias, res)
		return res, nil
	}
	if req.DryRun {
		return res, nil
	}
	if req.PlanID != res.PlanID {
		return nil, fmt.Errorf("%w：预览之后档案或目标机器的配置有改动，请重新预览", ErrChanged)
	}

	summary := "应用 Git 档案: " + layerLabel(b.Machine)
	if alias == "" {
		res.BackupID, err = s.applyLocal(summary, res.Changes)
	} else {
		res.BackupID, err = applyRemote(ctx, run, summary, snap.Home, res.Changes)
	}
	if err != nil {
		return nil, err
	}
	s.rememberApplied(b, alias, res)
	return res, nil
}

func (f plannedFile) change(home string) safefs.FileChange {
	display := "~/" + f.Rel
	c := safefs.FileChange{
		Path: path.Join(home, f.Rel), DisplayPath: display, ExistsBefore: f.Exists,
		OriginalContent: f.Old, NewContent: f.New, Mode: 0o600, Remove: f.Remove,
	}
	c.Diff = safefs.UnifiedDiff("a/"+display, "b/"+display, f.Old, f.New)
	return c
}

func (s *Service) applyLocal(summary string, planned []safefs.FileChange) (string, error) {
	changes := make([]safefs.FileChange, 0, len(planned))
	for _, c := range planned {
		target := c.Path
		// A ~/.gitconfig kept in a dotfiles folder stays a link; the linked file is edited.
		if real, err := filepath.EvalSymlinks(target); err == nil {
			target = real
		}
		fresh, err := s.SafeFS.BuildChange(target, c.DisplayPath, c.NewContent, c.Mode)
		if err != nil {
			return "", err
		}
		if fresh.OriginalContent != c.OriginalContent {
			return "", fmt.Errorf("%w: %s", ErrChanged, c.DisplayPath)
		}
		fresh.Remove = c.Remove
		changes = append(changes, fresh)
	}
	rec, err := s.SafeFS.ApplyChanges(summary, changes, func() error {
		cmd := exec.Command("git", "config", "--file", s.Paths.GitConfig, "--includes", "--list")
		cmd.Dir = os.TempDir()
		cmd.Env = gitEnv(s.Paths.HomeDir)
		if out, err := cmd.CombinedOutput(); err != nil {
			return fmt.Errorf("git config 校验失败: %s", strings.TrimSpace(string(out)))
		}
		return nil
	})
	if err != nil || rec == nil {
		return "", err
	}
	return rec.ID, nil
}

// putFunction replaces files on the target. The exported install script uses it too.
const putFunction = `# put FILE STAGED: replace FILE in one step and keep its permissions. Links are followed.
put() {
  dest=$1
  if [ -L "$dest" ]; then dest=$(readlink -f "$dest") || return 1; fi
  mkdir -p "$(dirname "$dest")" || return 1
  rm -f "$dest.opsctl-tmp"
  if [ -e "$dest" ]; then cp -p "$dest" "$dest.opsctl-tmp" || return 1; fi
  cat "$2" > "$dest.opsctl-tmp" && mv -f "$dest.opsctl-tmp" "$dest"
}
`

// applyScript writes the changes on a remote computer. It validates staged copies first, keeps
// originals in a backup folder that a opsctl installed there can also restore, and puts everything
// back when any step fails.
func applyScript(mark, home, summary string, changes []safefs.FileChange) (script, backupID string, err error) {
	now := time.Now()
	id := now.Format("20060102-150405") + "-" + mark[len(mark)-6:]
	rec := safefs.BackupRecord{ID: id, Summary: summary, CreatedAt: now}
	for i, c := range changes {
		meta := safefs.BackupFileMeta{Path: c.Path, DisplayPath: c.DisplayPath, Existed: c.ExistsBefore, Mode: 0o600}
		if c.ExistsBefore {
			meta.SnapshotName = fmt.Sprintf("file-%d.bak", i)
		}
		rec.Files = append(rec.Files, meta)
	}
	manifest, err := json.MarshalIndent(rec, "", "  ")
	if err != nil {
		return "", "", err
	}

	var sb strings.Builder
	sb.WriteString(scriptStart(mark))
	writeFile := func(target, content string) error {
		if strings.Contains(content, mark) {
			return errors.New("内容与临时标记冲突，请重试")
		}
		fmt.Fprintf(&sb, "cat > %s <<'%s' || fail \"写入临时文件失败\"\n%s%s\n", target, mark, withFinalNewline(content), mark)
		return nil
	}
	backupDir := path.Join(home, backupDirRel, id)
	sb.WriteString(putFunction + `main() {
cd / || fail "无法访问目标目录"
`)
	fmt.Fprintf(&sb, "B=%s\n", remote.Quote(backupDir))
	sb.WriteString(`mkdir -p "$B" || fail "无法创建备份目录"
T=$(mktemp -d "${TMPDIR:-/tmp}/opsctl.XXXXXX") || fail "无法创建临时目录"
trap 'rm -rf "$T"' EXIT
`)
	// Stage and validate everything before touching a real file.
	for i, c := range changes {
		if c.Remove {
			continue
		}
		staged := fmt.Sprintf(`"$T/%d"`, i)
		if err := writeFile(staged, c.NewContent); err != nil {
			return "", "", err
		}
		if strings.HasSuffix(c.Path, "gitconfig") {
			fmt.Fprintf(&sb, "git config --file %s --list </dev/null >/dev/null 2>&1 || fail %s\n", staged, remote.Quote(c.DisplayPath+" 没有通过 git 校验，未做任何修改"))
		}
	}
	// Files that were absent in the preview must still be absent; existing ones are backed up.
	for i, c := range changes {
		target := remote.Quote(c.Path)
		if !c.ExistsBefore {
			fmt.Fprintf(&sb, "[ ! -e %s ] || fail %s\n", target, remote.Quote(c.DisplayPath+" 刚刚被改动，请重新预览"))
			continue
		}
		fmt.Fprintf(&sb, "cp -p %s \"$B/file-%d.bak\" || fail \"备份失败，未做任何修改\"\n", target, i)
	}
	if err := writeFile(`"$B/manifest.json"`, string(manifest)); err != nil {
		return "", "", err
	}
	sb.WriteString("rollback() {\n")
	for i, c := range changes {
		target := remote.Quote(c.Path)
		if c.ExistsBefore {
			fmt.Fprintf(&sb, "put %s \"$B/file-%d.bak\"\n", target, i)
		} else {
			fmt.Fprintf(&sb, "rm -f %s\n", target)
		}
	}
	sb.WriteString("fail \"$1，已恢复原样\"\n}\n")
	for i, c := range changes {
		target := remote.Quote(c.Path)
		if c.Remove {
			fmt.Fprintf(&sb, "rm -f %s || rollback \"删除文件失败\"\n", target)
		} else {
			fmt.Fprintf(&sb, "put %s \"$T/%d\" || rollback \"写入文件失败\"\n", target, i)
		}
	}
	fmt.Fprintf(&sb, "git config --file %s --includes --list </dev/null >/dev/null 2>&1 || rollback \"写入后校验失败\"\n", remote.Quote(path.Join(home, mainConfigRel)))
	sb.WriteString("say done\n}\nmain\n")
	return sb.String(), id, nil
}

func applyRemote(ctx context.Context, run remote.Runner, summary, home string, changes []safefs.FileChange) (string, error) {
	mark, err := remote.NewMark()
	if err != nil {
		return "", err
	}
	script, id, err := applyScript(mark, home, summary, changes)
	if err != nil {
		return "", err
	}
	out, err := run(ctx, script)
	if err != nil {
		return "", err
	}
	if err := remote.ParseOutput(out, mark, func(string, string) {}, func(string, string) {}); err != nil {
		return "", err
	}
	return id, nil
}
