package gitprofile

import (
	"context"
	"fmt"
	"os/exec"
	"path"
	"strings"
	"time"

	"ops-studio/internal/remote"
)

const targetTimeout = 60 * time.Second

func (s *Service) localRunner() remote.Runner {
	return func(ctx context.Context, script string) (string, error) {
		cmd := exec.CommandContext(ctx, "sh", "-s")
		cmd.Env = gitEnv(s.Paths.HomeDir)
		return remote.Run(cmd, script)
	}
}

func (s *Service) runnerFor(alias string) remote.Runner {
	switch {
	case alias == "":
		return s.localRunner()
	case s.remote != nil:
		return s.remote(alias)
	}
	return remote.SSH(alias)
}

// snapshot is the state of a target computer that matters for installing a profile.
type snapshot struct {
	OS         string
	GitVersion string
	Home       string
	// Files maps home-relative paths to contents; absent files have no entry.
	Files map[string]string
	// Effective lists ~/.gitconfig settings with plain includes resolved.
	Effective []originEntry
	// Profiles lists the include.path values of ~/.gitconfig that load a generated profile.
	Profiles []string
	// Found reports which of the requested paths and commands exist.
	Found map[string]bool
}

// probeTest is the shell test for a probe: does the path exist, or is the command installed?
func probeTest(probe string) string {
	if name, ok := strings.CutPrefix(probe, "cmd:"); ok {
		return "command -v " + remote.Quote(name) + " >/dev/null 2>&1"
	}
	return "[ -e " + remote.QuotePath(probe) + " ]"
}

// scriptStart begins every script that calls git, which must not pick up a repository or settings from the
// environment.
func scriptStart(mark string) string {
	return remote.Prelude(mark) + "unset GIT_DIR GIT_WORK_TREE GIT_CONFIG GIT_CONFIG_GLOBAL\n"
}

func snapshotScript(mark string, at layout, probes []string) string {
	var sb strings.Builder
	sb.WriteString(scriptStart(mark))
	sb.WriteString(`main() {
command -v git >/dev/null 2>&1 || fail "对方没有安装 git"
[ -n "$HOME" ] && [ -d "$HOME" ] || fail "找不到对方的主目录"
cd / || fail "无法读取对方的文件"
say "os $(uname -s)"
say "git $(git --version)"
say "home $HOME"
main="$HOME/` + mainConfigRel + `"
if [ -e "$main" ]; then
  [ -f "$main" ] && [ -r "$main" ] || fail "~/.gitconfig 无法读取"
  emit "file ` + mainConfigRel + `" < "$main"
  git config --file "$main" --includes --show-origin --list -z </dev/null 2>/dev/null | emit effective
  git config --file "$main" --no-includes --get-all include.path </dev/null 2>/dev/null | while IFS= read -r p; do
    case $p in
      "~/"*) f=$HOME/${p#"~/"} ;;
      /*) f=$p ;;
      *) f=$HOME/$p ;;
    esac
    grep -q '^` + profileMarker + `' "$f" 2>/dev/null && say "profile $p"
  done
fi
managed="$HOME/` + at.config() + `"
[ -f "$managed" ] && emit "file ` + at.config() + `" < "$managed"
for f in "$HOME/` + at.files() + `"*; do
  [ -f "$f" ] && emit "file ` + at.files() + `${f##*/}" < "$f"
done
`)
	for _, p := range probes {
		fmt.Fprintf(&sb, "%s && say %s\n", probeTest(p), remote.Quote("found "+p))
	}
	sb.WriteString("say done\n}\nmain\n")
	return sb.String()
}

func takeSnapshot(ctx context.Context, run remote.Runner, at layout, probes []string) (*snapshot, error) {
	mark, err := remote.NewMark()
	if err != nil {
		return nil, err
	}
	out, err := run(ctx, snapshotScript(mark, at, probes))
	if err != nil {
		return nil, err
	}
	snap := &snapshot{Files: make(map[string]string), Found: make(map[string]bool)}
	err = remote.ParseOutput(out, mark, func(kind, rest string) {
		switch kind {
		case "os":
			snap.OS = rest
		case "git":
			snap.GitVersion = strings.TrimPrefix(rest, "git version ")
		case "home":
			snap.Home = path.Clean(rest)
		case "profile":
			snap.Profiles = append(snap.Profiles, rest)
		case "found":
			snap.Found[rest] = true
		}
	}, func(name, data string) {
		if rel, ok := strings.CutPrefix(name, "file "); ok {
			snap.Files[rel] = data
		} else if name == "effective" {
			snap.Effective = parseOriginList(data)
		}
	})
	if err != nil {
		return nil, err
	}
	return snap, nil
}
