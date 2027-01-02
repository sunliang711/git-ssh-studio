// Package probe reads the state of other computers over SSH, without changing anything on them.
package probe

import (
	"context"
	_ "embed"
	"errors"
	"fmt"
	"strings"
	"time"

	"ops-studio/internal/remote"
)

const (
	runTimeout = 60 * time.Second
	maxRows    = 500

	commonID = "common"
)

var (
	//go:embed sh/lib.sh
	libScript string
	//go:embed sh/common.sh
	commonScript string
)

// script is one probe. IDs are folder names on the other side.
type script struct {
	ID      string
	Content string
	// Root probes read more as root, and run as the login user when that is not possible.
	Root    bool
	Timeout time.Duration
}

// result is what one probe reported.
type result struct {
	Values map[string]string
	Tables map[string]*table
	// Err says why the probe did not finish. What it reported before is kept.
	Err error
}

type table struct {
	Rows      [][]string
	Truncated bool
}

// report is the outcome of all probes of one computer.
type report struct {
	Privilege remote.Privilege
	// Elevated tells whether the root probes ran as root.
	Elevated bool
	// SudoError says why the password did not help.
	SudoError string
	Results   map[string]*result
}

// uploads puts the probes into files. Each one runs in its own shell, and the root probes share one sudo.
func uploads(mark string, probes []script) []remote.File {
	var asUser, asRoot strings.Builder
	var files []remote.File
	for _, p := range probes {
		files = append(files, remote.File{Name: p.ID + "/probe.sh", Content: p.Content})
		to := &asUser
		if p.Root {
			to = &asRoot
		}
		fmt.Fprintf(to, "run_probe %s %d\n", p.ID, int(p.Timeout.Seconds()))
	}
	const start = "D=${0%/*}\n. \"$D/lib.sh\"\n"
	return append(files,
		remote.File{Name: "lib.sh", Content: remote.Prelude(mark) + libScript + remote.ElevateFunction},
		// The scripts of a probe see its own folder, and fail only for themselves.
		remote.File{Name: "child.sh", Content: ". ../lib.sh\nfail() { echo \"$*\" >&2; exit 1; }\n. ./probe.sh\n"},
		remote.File{Name: "root.sh", Content: start + asRoot.String()},
		remote.File{Name: "run.sh", Content: start + `trap 'cd / && rm -rf "$D"' EXIT
trap 'exit 1' HUP INT TERM PIPE
` + asUser.String() + `if elevate "$D/root.sh" "${1:-}"; then
  say elevated
else
  :
` + asRoot.String() + `fi
say done
`},
	)
}

// runProbes runs the probes on a computer. An empty password means none was given.
func runProbes(ctx context.Context, conn *remote.Conn, probes []script, password string) (*report, error) {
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
		var rep *report
		if rep, err = parseReport(out, mark); err == nil {
			return rep, nil
		}
	}
	cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer cancel()
	conn.Remove(cleanup, dir)
	return nil, err
}

func parseReport(out, mark string) (*report, error) {
	rep := &report{Results: make(map[string]*result)}
	var current *result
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
			current = &result{Values: make(map[string]string), Tables: make(map[string]*table), Err: errors.New("没有完成")}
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
				t = &table{}
				current.Tables[fields[0]] = t
			}
			if len(t.Rows) < maxRows {
				t.Rows = append(t.Rows, fields[1:])
			} else {
				t.Truncated = true
			}
		case "exit":
			code, message, _ := strings.Cut(rest, " ")
			current.Err = exitError(code, message)
			current = nil
		}
	}, func(string, string) {})
	return rep, err
}

func exitError(code, message string) error {
	switch {
	case code == "0":
		return nil
	case code == "124", code == "143":
		return errors.New("读取超时")
	case message != "":
		return errors.New(message)
	}
	return errors.New("读取失败，退出码 " + code)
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
