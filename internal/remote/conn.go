package remote

import (
	"archive/tar"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

// Failure says why a computer could not be used, for callers that offer a way out.
type Failure string

const (
	HostKeyUnknown Failure = "host_key_unknown"
	HostKeyChanged Failure = "host_key_changed"
	AuthFailed     Failure = "auth"
	Unreachable    Failure = "unreachable"
	// Unsupported means the computer answered, but not with a usable POSIX shell.
	Unsupported Failure = "unsupported"
)

// Error is a failure to use a computer. Anything that goes wrong in a script is not one.
type Error struct {
	Kind    Failure
	Message string
}

func (e *Error) Error() string { return e.Message }

// Conn runs commands on one SSH host. Commands within a minute of each other share a connection, so that a key
// agent asks only once.
type Conn struct {
	alias string
	args  []string
}

// A socket path may have 104 bytes on macOS and 108 on Linux, with the final zero. While connecting, ssh appends
// a dot and 16 characters to it.
const maxSocketPath = 103 - 17

// Dial prepares a connection to the host with the given alias, which must have been validated. Sockets of
// shared connections are kept in socketDir. Nothing is sent before the first command.
func Dial(ctx context.Context, alias, socketDir string) *Conn {
	args := append([]string{"-T"}, Options(ConnectTimeout)...)
	args = append(args,
		"-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=3",
		// Unknown and changed host keys are for the user to judge, whatever the SSH config says.
		"-o", "StrictHostKeyChecking=yes",
		"-o", "ClearAllForwardings=yes", "-o", "ForwardAgent=no", "-o", "ForwardX11=no",
		"-o", "RemoteCommand=none", "-o", "PermitLocalCommand=no",
	)
	if socket := socketFor(ctx, alias, socketDir, args); socket != "" {
		args = append(args, "-o", "ControlMaster=auto", "-o", "ControlPath="+quoteOption(socket), "-o", "ControlPersist=60")
	} else {
		args = append(args, "-o", "ControlMaster=no", "-o", "ControlPath=none")
	}
	return &Conn{alias: alias, args: args}
}

// socketFor names the socket after everything ssh would use for the alias. ssh's own %C only covers the
// address and user, so an alias could slip through the connection of another one with a different key or
// without its host key being checked. The result is empty when the connection cannot be shared.
func socketFor(ctx context.Context, alias, socketDir string, args []string) string {
	config, err := exec.CommandContext(ctx, "ssh", append(append([]string{}, args...), "-G", alias)...).Output()
	if err != nil {
		return ""
	}
	sum := sha256.Sum256(config)
	socket := filepath.Join(socketDir, hex.EncodeToString(sum[:8]))
	if len(socket) > maxSocketPath || os.MkdirAll(socketDir, 0o700) != nil {
		return ""
	}
	// Percent signs are not placeholders here.
	return strings.ReplaceAll(socket, "%", "%%")
}

// quoteOption keeps an option value with spaces in one piece.
func quoteOption(v string) string {
	if strings.ContainsAny(v, " \t") {
		return `"` + v + `"`
	}
	return v
}

// Run executes a command with the login shell of the other side and returns what it printed. A command that
// fails is an *exec.ExitError, a connection that fails an *Error. stdin may carry a password: it is passed on
// and nothing else is done with it.
func (c *Conn) Run(ctx context.Context, command string, stdin io.Reader) (stdout, stderr string, err error) {
	var out, errOut bytes.Buffer
	cmd := exec.CommandContext(ctx, "ssh", append(append([]string{}, c.args...), c.alias, command)...)
	cmd.Stdin, cmd.Stdout, cmd.Stderr = stdin, &out, &errOut
	// A shared connection that stays in the background must not keep this waiting.
	cmd.WaitDelay = 2 * time.Second
	err = cmd.Run()
	if errors.Is(err, exec.ErrWaitDelay) {
		err = nil
	}
	var exit *exec.ExitError
	switch {
	case err == nil:
	case ctx.Err() != nil:
		err = &Error{Unreachable, fmt.Sprintf("连接 %s 超时", c.alias)}
	case !errors.As(err, &exit):
		err = fmt.Errorf("运行 ssh 失败: %w", err)
	case exit.ExitCode() == 255:
		err = c.explain(errOut.String())
	}
	return out.String(), errOut.String(), err
}

func (c *Conn) explain(stderr string) *Error {
	has := func(s string) bool { return strings.Contains(stderr, s) }
	switch {
	case has("REMOTE HOST IDENTIFICATION HAS CHANGED"):
		return &Error{HostKeyChanged, fmt.Sprintf("%s 的主机指纹和以前记录的不一样，请先在「SSH 主机」里核对", c.alias)}
	case has("Host key verification failed"):
		return &Error{HostKeyUnknown, fmt.Sprintf("还没有确认过 %s 的主机指纹，请先在终端里连接一次并核对", c.alias)}
	case has("Permission denied"), has("Too many authentication failures"):
		return &Error{AuthFailed, fmt.Sprintf("%s 拒绝登录，需要能免密登录", c.alias)}
	}
	lines := strings.Split(strings.TrimSpace(stderr), "\n")
	return &Error{Unreachable, fmt.Sprintf("连不上 %s: %s", c.alias, strings.TrimSpace(lines[len(lines)-1]))}
}

// File is a file to upload. The name may contain folders.
type File struct {
	Name    string
	Content string
}

// Upload puts files into a new temporary folder that only the login user can read, and returns its path. The
// caller removes the folder.
func (c *Conn) Upload(ctx context.Context, files []File) (dir string, err error) {
	return c.UploadWithPaths(ctx, files, nil)
}

// UploadWithPaths streams both inline files and local disk files (archivePath -> diskPath) into a new temporary folder.
func (c *Conn) UploadWithPaths(ctx context.Context, files []File, localPaths map[string]string) (dir string, err error) {
	mark, err := NewMark()
	if err != nil {
		return "", err
	}

	var stdin io.Reader
	var pr *io.PipeReader
	var errCh chan error
	if len(localPaths) == 0 {
		var archive bytes.Buffer
		if err := writeTarArchive(&archive, files, nil); err != nil {
			return "", err
		}
		stdin = &archive
	} else {
		var pw *io.PipeWriter
		pr, pw = io.Pipe()
		errCh = make(chan error, 1)
		go func() {
			writeErr := writeTarArchive(pw, files, localPaths)
			_ = pw.CloseWithError(writeErr)
			errCh <- writeErr
		}()
		stdin = pr
	}

	// One line without backslashes, because the login shell may be csh or fish.
	script := `umask 077; d=$(mktemp -d "${TMPDIR:-/tmp}/opsctl.XXXXXXXXXX") || exit 1; ` +
		`if tar -xof - -C "$d"; then echo "` + mark + ` $d"; else rm -rf "$d"; exit 1; fi`
	out, stderr, err := c.Run(ctx, "sh -c "+Quote(script), stdin)
	if pr != nil {
		_ = pr.Close()
		// Ignore ErrClosedPipe caused when the remote process exits without reading stdin.
		if tarErr := <-errCh; tarErr != nil && !errors.Is(tarErr, io.ErrClosedPipe) && err == nil {
			return "", tarErr
		}
	}
	var failure *Error
	if errors.As(err, &failure) {
		return "", err
	}
	// A command that ran and failed is explained below.
	if exit := (*exec.ExitError)(nil); err != nil && !errors.As(err, &exit) {
		return "", err
	}
	for line := range strings.Lines(out) {
		if dir, ok := strings.CutPrefix(strings.TrimRight(line, "\r\n"), mark+" "); ok && strings.HasPrefix(dir, "/") {
			return dir, nil
		}
	}
	if strings.Contains(stderr, "mktemp:") || strings.Contains(stderr, "tar:") {
		return "", fmt.Errorf("无法在 %s 上创建临时文件: %s", c.alias, strings.TrimSpace(stderr))
	}
	return "", &Error{Unsupported, fmt.Sprintf("%s 没有标准的命令行环境，不支持查看状态", c.alias)}
}

func writeTarArchive(w io.Writer, files []File, localPaths map[string]string) error {
	tw := tar.NewWriter(w)
	for _, f := range files {
		if err := tw.WriteHeader(&tar.Header{Name: f.Name, Mode: 0o600, Size: int64(len(f.Content))}); err != nil {
			return err
		}
		if _, err := io.WriteString(tw, f.Content); err != nil {
			return err
		}
	}
	for archiveName, diskPath := range localPaths {
		f, err := os.Open(diskPath)
		if err != nil {
			return err
		}
		info, statErr := f.Stat()
		if statErr != nil {
			_ = f.Close()
			return statErr
		}
		if hdrErr := tw.WriteHeader(&tar.Header{Name: archiveName, Mode: 0o600, Size: info.Size()}); hdrErr != nil {
			_ = f.Close()
			return hdrErr
		}
		_, copyErr := io.Copy(tw, f)
		_ = f.Close()
		if copyErr != nil {
			return copyErr
		}
	}
	return tw.Close()
}

// Remove deletes a folder made by Upload. It is a second try for when the script in it could not do so itself.
func (c *Conn) Remove(ctx context.Context, dir string) {
	_, _, _ = c.Run(ctx, "rm -rf "+Quote(dir), nil)
}
