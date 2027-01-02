package gitprofile

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"os/exec"
	"path"
	"strings"
	"time"
)

const targetTimeout = 60 * time.Second

// scriptRunner feeds a POSIX shell script to `sh -s` on a target computer.
type scriptRunner func(ctx context.Context, script string) (stdout string, err error)

func runScript(cmd *exec.Cmd, script string) (string, error) {
	var stdout, stderr bytes.Buffer
	cmd.Stdin = strings.NewReader(script)
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	err := cmd.Run()
	if err != nil {
		if msg := strings.TrimSpace(stderr.String()); msg != "" {
			err = errors.New(msg)
		}
	}
	return stdout.String(), err
}

func (s *Service) localRunner() scriptRunner {
	return func(ctx context.Context, script string) (string, error) {
		cmd := exec.CommandContext(ctx, "sh", "-s")
		cmd.Env = gitEnv(s.Paths.HomeDir)
		return runScript(cmd, script)
	}
}

func sshRunner(alias string) scriptRunner {
	return func(ctx context.Context, script string) (string, error) {
		cmd := exec.CommandContext(ctx, "ssh", "-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", alias, "sh -s")
		out, err := runScript(cmd, script)
		if err != nil {
			return "", fmt.Errorf("连接 %s 失败（需要能免密登录，且对方是 Linux 或 macOS）: %w", alias, err)
		}
		return out, nil
	}
}

func (s *Service) runnerFor(alias string) scriptRunner {
	switch {
	case alias == "":
		return s.localRunner()
	case s.remote != nil:
		return s.remote(alias)
	}
	return sshRunner(alias)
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

func shellQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}

// shellPath quotes a path and lets the target expand a leading ~/ itself.
func shellPath(p string) string {
	if rest, ok := strings.CutPrefix(p, "~/"); ok {
		return `"$HOME"/` + shellQuote(rest)
	}
	return shellQuote(p)
}

// probeTest is the shell test for a probe: does the path exist, or is the command installed?
func probeTest(probe string) string {
	if name, ok := strings.CutPrefix(probe, "cmd:"); ok {
		return "command -v " + shellQuote(name) + " >/dev/null 2>&1"
	}
	return "[ -e " + shellPath(probe) + " ]"
}

func newNonce() (string, error) {
	b := make([]byte, 8)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return "opsctl" + hex.EncodeToString(b), nil
}

// scriptPrelude defines helpers. Lines meant for opsctl start with a random mark, so greetings printed
// by the target's shell startup files cannot be mistaken for results.
const scriptPrelude = `M=%s
PATH="$PATH:/usr/local/bin:/opt/homebrew/bin"
export PATH
unset GIT_DIR GIT_WORK_TREE GIT_CONFIG GIT_CONFIG_GLOBAL
umask 077
say() { printf '%%s %%s\n' "$M" "$*"; }
fail() { say "error $*"; exit 0; }
emit() { say "begin $1"; od -An -v -tx1; say "end"; }
`

func snapshotScript(nonce string, at layout, probes []string) string {
	var sb strings.Builder
	fmt.Fprintf(&sb, scriptPrelude, nonce)
	// Everything runs from a function called on the last line, so a cut-off transfer executes nothing.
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
		fmt.Fprintf(&sb, "%s && say %s\n", probeTest(p), shellQuote("found "+p))
	}
	sb.WriteString("say done\n}\nmain\n")
	return sb.String()
}

// parseScriptOutput hands over the marked lines and decoded data blocks of a script's output.
func parseScriptOutput(out, nonce string, onLine func(kind, rest string), onBlock func(name, data string)) error {
	block, inBlock := "", false
	var data strings.Builder
	finished := false
	for _, line := range strings.Split(out, "\n") {
		rest, marked := strings.CutPrefix(line, nonce+" ")
		switch {
		case marked && inBlock && rest == "end":
			raw, err := hex.DecodeString(data.String())
			if err != nil {
				return errors.New("对方返回的内容不完整")
			}
			onBlock(block, string(raw))
			inBlock = false
		case inBlock:
			for _, f := range strings.Fields(line) {
				data.WriteString(f)
			}
		case marked:
			kind, arg, _ := strings.Cut(rest, " ")
			switch kind {
			case "begin":
				block, inBlock = arg, true
				data.Reset()
			case "error":
				return errors.New(arg)
			case "done":
				finished = true
			default:
				onLine(kind, arg)
			}
		}
	}
	if !finished {
		return errors.New("对方没有返回完整结果，可能不是 Linux 或 macOS 主机")
	}
	return nil
}

func takeSnapshot(ctx context.Context, run scriptRunner, at layout, probes []string) (*snapshot, error) {
	nonce, err := newNonce()
	if err != nil {
		return nil, err
	}
	out, err := run(ctx, snapshotScript(nonce, at, probes))
	if err != nil {
		return nil, err
	}
	snap := &snapshot{Files: make(map[string]string), Found: make(map[string]bool)}
	err = parseScriptOutput(out, nonce, func(kind, rest string) {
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
