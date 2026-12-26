package gitcfg

import (
	"os"

	"git-ssh-studio/internal/safefs"
)

// workset accumulates pending edits to several files in memory, so that one save can touch
// ~/.gitconfig, included files, and allowed_signers and still be previewed and written as one unit.
type workset struct {
	editor        *Editor
	files         map[string]*workFile
	order         []string
	allowExternal bool
}

type workFile struct {
	content string
	mode    os.FileMode
	// gitConfig marks files that must pass `git config --list` after writing.
	gitConfig bool
}

func (e *Editor) newWorkset() *workset {
	return &workset{editor: e, files: make(map[string]*workFile)}
}

// open loads path once; later calls see the edits already made in this workset.
func (w *workset) open(path string, mode os.FileMode, gitConfig bool) (*workFile, error) {
	if f, ok := w.files[path]; ok {
		return f, nil
	}
	content, err := readOrEmpty(path)
	if err != nil {
		return nil, err
	}
	f := &workFile{content: content, mode: mode, gitConfig: gitConfig}
	w.files[path] = f
	w.order = append(w.order, path)
	return f, nil
}

func (w *workset) openGitConfig(rawTarget string) (*workFile, string, error) {
	path, mode, err := w.editor.resolveWritableGitConfigWithOpts(rawTarget, w.allowExternal)
	if err != nil {
		return nil, "", err
	}
	f, err := w.open(path, mode, true)
	return f, path, err
}

// commit previews (dryRun) or writes every opened file, verifying each touched Git config.
func (w *workset) commit(summary string, dryRun bool) (*EditPreviewResponse, error) {
	e := w.editor
	changes := make([]safefs.FileChange, 0, len(w.order))
	for _, path := range w.order {
		f := w.files[path]
		chg, err := e.SafeFS.BuildChange(path, e.Paths.CollapseHome(path), f.content, f.mode)
		if err != nil {
			return nil, err
		}
		changes = append(changes, chg)
	}
	return e.commitChanges(summary, changes, dryRun, func() error {
		for _, path := range w.order {
			if !w.files[path].gitConfig || !fileExists(path) {
				continue
			}
			if err := e.verifyGitConfig(path)(); err != nil {
				return err
			}
		}
		return nil
	})
}
