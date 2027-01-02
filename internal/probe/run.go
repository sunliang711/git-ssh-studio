// Package probe reads the state of other computers over SSH, without changing anything on them.
package probe

import (
	"context"
	_ "embed"
	"fmt"
	"strings"
	"time"

	"ops-studio/internal/remote"
)

const (
	// overhead is the time for connecting, uploading and sudo.
	overhead = 30 * time.Second
	maxRows  = 500
	// defaultTimeout applies to probes without a time limit of their own.
	defaultTimeout = 10 * time.Second

	commonID = "common"
)

var (
	//go:embed sh/lib.sh
	libScript string
	//go:embed sh/common.sh
	commonScript string
)

// Common reads the facts every computer has.
var Common = Script{ID: commonID, Content: commonScript, Timeout: 10 * time.Second}

// Script is one probe. IDs are folder names on the other side.
type Script struct {
	ID      string
	Content string
	// Root probes read more as root, and run as the login user when that is not possible.
	Root    bool
	Timeout time.Duration
	// Commands are looked for as well. The result names the missing ones.
	Commands []string
}

// Result is what one probe reported.
type Result struct {
	Values map[string]string `json:"values"`
	Tables map[string]*Table `json:"tables"`
	// Missing lists the required commands that the computer does not have.
	Missing []string `json:"missing"`
	// Error says why the probe did not finish. What it reported before is kept.
	Error string `json:"error,omitempty"`
}

// Table holds the rows a probe reported.
type Table struct {
	Rows      [][]string `json:"rows"`
	Truncated bool       `json:"truncated"`
}

// Report is the outcome of all probes of one computer.
type Report struct {
	Privilege remote.Privilege
	// Elevated tells whether the root probes ran as root.
	Elevated bool
	// SudoError says why the password did not help.
	SudoError string
	Results   map[string]*Result
}

// uploads puts the probes into files. Each one runs in its own shell, and the root probes share one sudo.
func uploads(mark string, probes []Script) []remote.File {
	var asUser, asRoot []Script
	for _, p := range probes {
		if p.Root {
			asRoot = append(asRoot, p)
		} else {
			asUser = append(asUser, p)
		}
	}
	const start = "D=${0%/*}\n. \"$D/lib.sh\"\n"
	return append(Files(mark, probes),
		remote.File{Name: "root.sh", Content: start + Commands(asRoot)},
		remote.File{Name: "run.sh", Content: start + `trap 'cd / && rm -rf "$D"' EXIT
trap 'exit 1' HUP INT TERM PIPE
` + Commands(asUser) + `if elevate "$D/root.sh" "${1:-}"; then
  say elevated
else
  :
` + Commands(asRoot) + `fi
say done
`},
	)
}

// Files returns what Commands needs in the folder $D. Its lib.sh must be sourced first.
func Files(mark string, probes []Script) []remote.File {
	files := []remote.File{
		{Name: "lib.sh", Content: remote.Prelude(mark) + libScript + remote.ElevateFunction},
		// The scripts of a probe see its own folder, and fail only for themselves.
		{Name: "child.sh", Content: ". ../lib.sh\nfail() { echo \"$*\" >&2; exit 1; }\n. ./probe.sh\n"},
	}
	for _, p := range probes {
		files = append(files, remote.File{Name: p.ID + "/probe.sh", Content: p.Content})
	}
	return files
}

// Commands returns the shell commands that run probes, one after the other.
func Commands(probes []Script) string {
	var sb strings.Builder
	for _, p := range probes {
		// A limit of 0 would mean none.
		fmt.Fprintf(&sb, "run_probe %s %d", p.ID, max(1, int(p.Timeout.Seconds())))
		for _, c := range p.Commands {
			sb.WriteString(" " + remote.Quote(c))
		}
		sb.WriteString("\n")
	}
	return sb.String()
}

// runProbes runs the probes on a computer. An empty password means none was given.
func runProbes(ctx context.Context, conn *remote.Conn, probes []Script, password string) (*Report, error) {
	mark, err := remote.NewMark()
	if err != nil {
		return nil, err
	}
	stdin, err := remote.PasswordInput(password)
	if err != nil {
		return nil, err
	}
	dir, err := conn.Upload(ctx, uploads(mark, probes))
	if err != nil {
		return nil, err
	}
	command := "sh " + remote.Quote(dir+"/run.sh")
	if password == "" {
		stdin = nil
	} else {
		command += " password"
	}
	out, _, err := conn.Run(ctx, command, stdin)
	if err == nil {
		var rep *Report
		if rep, err = Parse(out, mark); err == nil {
			return rep, nil
		}
	}
	cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer cancel()
	conn.Remove(cleanup, dir)
	return nil, err
}

// Parse reads what the probes printed.
func Parse(out, mark string) (*Report, error) {
	rep := &Report{Results: make(map[string]*Result)}
	var current *Result
	err := remote.ParseOutput(out, mark, func(kind, rest string) {
		switch kind {
		case "privilege":
			rep.Privilege = remote.Privilege(rest)
		case "elevated":
			rep.Elevated = true
		case "sudo":
			reason, detail, _ := strings.Cut(rest, " ")
			rep.SudoError = sudoError(reason, detail)
		case "probe":
			current = &Result{Values: make(map[string]string), Tables: make(map[string]*Table), Missing: []string{}, Error: "没有完成"}
			rep.Results[rest] = current
		}
		if current == nil {
			return
		}
		switch fields := strings.Split(rest, "\t"); kind {
		case "set":
			if len(fields) == 2 {
				current.Values[fields[0]] = fields[1]
			}
		case "row":
			t := current.Tables[fields[0]]
			if t == nil {
				t = &Table{}
				current.Tables[fields[0]] = t
			}
			if len(t.Rows) < maxRows {
				t.Rows = append(t.Rows, fields[1:])
			} else {
				t.Truncated = true
			}
		case "missing":
			current.Missing = append(current.Missing, rest)
		case "exit":
			code, message, _ := strings.Cut(rest, " ")
			current.Error = exitError(code, message)
			current = nil
		}
	}, func(string, string) {})
	return rep, err
}

func exitError(code, message string) string {
	switch {
	case code == "0":
		return ""
	case code == "124", code == "143":
		return "读取超时"
	case message != "":
		return message
	}
	return "读取失败，退出码 " + code
}

func sudoError(reason, detail string) string {
	switch reason {
	case "wrong":
		return "密码不正确"
	case "denied":
		return "这个用户没有 sudo 权限"
	}
	return "sudo 没有成功: " + detail
}
