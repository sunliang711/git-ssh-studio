// Package remote runs shell scripts on other computers over SSH and reads back what they report.
package remote

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

// ConnectTimeout is how long to wait for a computer to answer.
const ConnectTimeout = 10 * time.Second

// Options are the ssh and scp arguments for running unattended: fail instead of asking for anything.
func Options(connectTimeout time.Duration) []string {
	return []string{"-o", "BatchMode=yes", "-o", "ConnectTimeout=" + strconv.Itoa(int(connectTimeout.Seconds()))}
}

// Runner feeds a POSIX shell script to `sh -s` on a target computer.
type Runner func(ctx context.Context, script string) (stdout string, err error)

// SSH runs scripts on the host with the given alias, which must have been validated.
func SSH(alias string) Runner {
	return func(ctx context.Context, script string) (string, error) {
		args := append([]string{"-T"}, Options(ConnectTimeout)...)
		out, err := Run(exec.CommandContext(ctx, "ssh", append(args, alias, "sh -s")...), script)
		if err != nil {
			return "", fmt.Errorf("连接 %s 失败（需要能免密登录，且对方是 Linux 或 macOS）: %w", alias, err)
		}
		return out, nil
	}
}

// Run feeds a script to a command. When it fails, the error is what it printed to standard error.
func Run(cmd *exec.Cmd, script string) (string, error) {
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
