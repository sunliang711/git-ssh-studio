package remote

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
)

// Quote makes a shell word of any text.
func Quote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}

// QuotePath quotes a path and lets the target expand a leading ~/ itself.
func QuotePath(p string) string {
	if rest, ok := strings.CutPrefix(p, "~/"); ok {
		return `"$HOME"/` + Quote(rest)
	}
	return Quote(p)
}

// NewMark returns the random mark that one script puts before the lines meant for opsctl, so greetings
// printed by the target's shell startup files cannot be mistaken for results.
func NewMark() (string, error) {
	b := make([]byte, 8)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return "opsctl" + hex.EncodeToString(b), nil
}

// Prelude starts a script whose output ParseOutput reads. It defines:
//
//	say KIND TEXT   report a line; the script must end with "say done"
//	fail MESSAGE    report an error and stop
//	emit NAME       report standard input, whatever it contains, as a block
//
// The rest of the script belongs in a function called on the last line, so that a cut-off transfer
// executes nothing.
func Prelude(mark string) string {
	return fmt.Sprintf(`M=%s
PATH="$PATH:/usr/local/bin:/opt/homebrew/bin"
export PATH
umask 077
say() { printf '%%s %%s\n' "$M" "$*"; }
fail() { say "error $*"; exit 0; }
emit() { say "begin $1"; od -An -v -tx1; say "end"; }
`, mark)
}

// ParseOutput hands over the marked lines and decoded data blocks of a script's output.
func ParseOutput(out, mark string, onLine func(kind, rest string), onBlock func(name, data string)) error {
	block, inBlock := "", false
	var data strings.Builder
	finished := false
	for _, line := range strings.Split(out, "\n") {
		rest, marked := strings.CutPrefix(line, mark+" ")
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
