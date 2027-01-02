package gitprofile

import (
	"path"
	"path/filepath"
	"regexp"
	"strings"

	"ops-studio/internal/gitcfg"
)

const (
	mainConfigRel = ".gitconfig"
	backupDirRel  = ".local/state/opsctl/backups"

	// fileRefPrefix is how the stored layers point at an attached file. Git does not know it: it becomes
	// the real location when a profile is put together, so the layers do not depend on that location.
	fileRefPrefix = "@files/"
)

// A name right before the @ makes it part of an address, such as ssh://git@files/repo.
var fileRefRegex = regexp.MustCompile(`(^|[^A-Za-z0-9._%+/-])` + fileRefPrefix + `([A-Za-z0-9._-]+)`)

// layout is where profiles are installed on every target computer. Paths are relative to the home
// directory, which differs between computers.
type layout struct{ dir string }

func (s *Service) layout() layout {
	return layout{dir: filepath.ToSlash(strings.TrimPrefix(s.Paths.GitProfileDir, s.Paths.HomeDir+string(filepath.Separator)))}
}

func (l layout) config() string { return l.dir + "/profile.gitconfig" }

func (l layout) files() string { return l.dir + "/files/" }

// expandFileRefs replaces references to attached files with the place where they get installed.
func (l layout) expandFileRefs(text string) string {
	return fileRefRegex.ReplaceAllString(text, "${1}~/"+l.files()+"${2}")
}

// collapseFileRefs turns paths of installed files back into references.
func (l layout) collapseFileRefs(text, home string) string {
	for _, h := range []string{"~", home} {
		text = strings.ReplaceAll(text, h+"/"+l.files(), fileRefPrefix)
	}
	return text
}

// linked reports whether entries of ~/.gitconfig include the installed profile, and whether that include
// comes before every other setting.
func (l layout) linked(entries []gitcfg.ConfigEntry, home string) (linked, first bool) {
	for i, e := range entries {
		if entryID(e) == "include.path" && includedFile(home, e.Value) == path.Join(home, l.config()) {
			return true, i == 0
		}
	}
	return false, false
}

// includedFile returns the file that an include.path of ~/.gitconfig stands for.
func includedFile(home, value string) string {
	if rest, ok := strings.CutPrefix(value, "~/"); ok {
		return path.Join(home, rest)
	}
	if !path.IsAbs(value) {
		return path.Join(home, value)
	}
	return path.Clean(value)
}
