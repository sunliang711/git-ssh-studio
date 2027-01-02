package jobs

import (
	"context"
	_ "embed"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"ops-studio/internal/probe"
	"ops-studio/internal/remote"
	"ops-studio/internal/tools"
)

// The scripts of a job live in a temporary folder on the other side. The login user owns the folder and the files
// it needs to read later; the steps themselves usually run as root.
var (
	//go:embed sh/job.sh
	jobScript string
	//go:embed sh/functions.sh
	jobFunctions string
	//go:embed sh/launch.sh
	launchScript string
	//go:embed sh/poll.sh
	pollScript string
)

const (
	previewTimeout = 60 * time.Second
	launchTimeout  = 60 * time.Second
	uploadTimeout  = 10 * time.Minute
	pollTimeout    = 40 * time.Second
	pollLimit      = 256 << 10
	previewLimit   = 64 << 10
)

// work is what to run on a computer, fixed at the time of the preview.
type work struct {
	tool        *tools.Tool
	action      *tools.Action
	run         [][]string
	shown       [][]string
	prepare     func(ctx context.Context) ([]remote.File, map[string]string, error)
	extraInline []remote.File
	extraPaths  map[string]string
}

// steps builds the script that runs every step and stops at the first failure.
func (w *work) steps(extra []string) string {
	var sb strings.Builder
	// Tools write system files, so they need the usual rights mask and not the one of the scripts around them.
	sb.WriteString(`D=${0%/*}
umask 022
PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin${PATH:+:$PATH}"
HOME="${HOME:-/}"
export PATH HOME
cd /
`)
	for i, args := range w.run {
		fmt.Fprintf(&sb, "printf '%%s\\n' %s\n", remote.Quote("$ "+w.commandLine(i, extra)))
		var words []string
		for _, word := range w.tool.Interpreter {
			words = append(words, remote.Quote(word))
		}
		words = append(words, `"$D"/files/`+remote.Quote(w.tool.Entry))
		for _, arg := range append(append([]string{}, args...), extra...) {
			words = append(words, remote.Quote(arg))
		}
		sb.WriteString(strings.Join(words, " ") + " </dev/null || exit $?\n")
	}
	return sb.String()
}

// commandLine shows a step the way one would type it, without secrets.
func (w *work) commandLine(step int, extra []string) string {
	words := []string{w.tool.Entry}
	for _, arg := range append(append([]string{}, w.shown[step]...), extra...) {
		if arg == "" || strings.ContainsAny(arg, " \t'\"\\$`&|;<>()*?[]{}#~!") {
			arg = remote.Quote(arg)
		}
		words = append(words, arg)
	}
	return strings.Join(words, " ")
}

func (w *work) toolFiles() []remote.File {
	var files []remote.File
	for _, name := range w.tool.Files {
		files = append(files, remote.File{Name: "files/" + name, Content: w.tool.Contents[name]})
	}
	files = append(files, w.extraInline...)
	return files
}

const scriptStart = "D=${0%/*}\n. \"$D/lib.sh\"\n"

// sudoCommand runs a script of the folder that may need a password.
func sudoCommand(dir, script, password string) (command string, err error) {
	if _, err := remote.PasswordInput(password); err != nil {
		return "", err
	}
	command = "sh " + remote.Quote(dir+"/"+script)
	if password != "" {
		command += " password"
	}
	return command, nil
}

func sudoInput(password string) *strings.Reader {
	if password == "" {
		return strings.NewReader("")
	}
	return strings.NewReader(password + "\n")
}

// previewResult is what the steps say they would do.
type previewResult struct {
	Output   string `json:"output"`
	ExitCode int    `json:"exit_code"`
}

// preview runs the steps with the arguments that make them only report.
func (w *work) preview(ctx context.Context, conn *remote.Conn, password string) (*previewResult, error) {
	ctx, cancel := context.WithTimeout(ctx, previewTimeout)
	defer cancel()
	mark, err := remote.NewMark()
	if err != nil {
		return nil, err
	}
	run := `elevate "$D/inner.sh" "${1:-}"`
	if !w.action.Preview.Root {
		run, password = `sh "$D/inner.sh" </dev/null`, ""
	}
	files := append(w.toolFiles(),
		remote.File{Name: "lib.sh", Content: remote.Prelude(mark) + remote.ElevateFunction},
		remote.File{Name: "steps.sh", Content: w.steps(w.action.Preview.Append)},
		remote.File{Name: "inner.sh", Content: `D=${0%/*}
limit=
command -v timeout >/dev/null 2>&1 && limit="timeout 40"
$limit sh "$D/steps.sh" </dev/null >"$D/out" 2>&1
echo $? >"$D/code"
`},
		remote.File{Name: "run.sh", Content: scriptStart + `trap 'cd / && rm -rf "$D"' EXIT
trap 'exit 1' HUP INT TERM PIPE
: >"$D/out"; : >"$D/code"
` + run + fmt.Sprintf(`
head -c %d "$D/out" | emit out
say "code $(cat "$D/code")"
say done
`, previewLimit)},
	)
	dir, err := conn.Upload(ctx, files)
	if err != nil {
		return nil, err
	}
	command, err := sudoCommand(dir, "run.sh", password)
	if err != nil {
		return nil, err
	}
	out, _, err := conn.Run(ctx, command, sudoInput(password))
	res := &previewResult{ExitCode: -1}
	if err == nil {
		err = remote.ParseOutput(out, mark, func(kind, rest string) {
			if n, convErr := strconv.Atoi(rest); kind == "code" && convErr == nil {
				res.ExitCode = n
			}
		}, func(_, data string) { res.Output = strings.ToValidUTF8(data, "�") })
	}
	if err != nil {
		cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
		defer cancel()
		conn.Remove(cleanup, dir)
		return nil, err
	}
	return res, nil
}

// upload puts everything a job needs on the computer, without starting it.
func (w *work) upload(ctx context.Context, conn *remote.Conn, mark, unit string) (dir string, err error) {
	timeout := launchTimeout
	if len(w.extraPaths) > 0 {
		timeout = uploadTimeout
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	probes := []probe.Script{probe.Common, probe.ScriptOf(w.tool)}
	files := append(w.toolFiles(), probe.Files(mark, probes)...)
	for i := range files {
		if files[i].Name == "lib.sh" {
			files[i].Content += "UNIT=" + unit + "\n"
		}
	}
	launch := `sh "$D/launch.sh" </dev/null`
	if w.action.Root {
		launch = `elevate "$D/launch.sh" "${1:-}"`
	}
	return conn.UploadWithPaths(ctx, append(files,
		remote.File{Name: "functions.sh", Content: jobFunctions + "probes() {\n" + probe.Commands(probes) + "}\n"},
		remote.File{Name: "steps.sh", Content: w.steps(nil)},
		remote.File{Name: "job.sh", Content: jobScript},
		remote.File{Name: "launch.sh", Content: launchScript},
		remote.File{Name: "poll.sh", Content: pollScript},
		// These files belong to the login user, who reads them while root writes them.
		remote.File{Name: "start.sh", Content: scriptStart + `: >"$D/log"; : >"$D/result"; : >"$D/pid"
` + launch + "\nsay done\n"},
	), w.extraPaths)
}

// launch starts an uploaded job. It is done once the job runs on its own. Only a sudo that refuses is an error that
// says for sure that nothing ran.
func launch(ctx context.Context, conn *remote.Conn, dir, mark, password string) error {
	ctx, cancel := context.WithTimeout(ctx, launchTimeout)
	defer cancel()
	command, err := sudoCommand(dir, "start.sh", password)
	if err != nil {
		return err
	}
	out, _, err := conn.Run(ctx, command, sudoInput(password))
	if err != nil {
		return err
	}
	rep, err := probe.Parse(out, mark)
	if err == nil && rep.SudoError != "" {
		return errors.New(rep.SudoError)
	}
	return err
}

// progress is what a look at a running job shows.
type progress struct {
	// Gone means the folder no longer exists.
	Gone      bool
	Unstarted bool
	Alive     bool
	Size      int64
	Log       string
	// Result is empty until the job is complete.
	Result string
}

// poll looks at a job and fetches up to limit bytes of its output from an offset on.
func poll(ctx context.Context, conn *remote.Conn, dir, mark string, offset, limit int64) (*progress, error) {
	ctx, cancel := context.WithTimeout(ctx, pollTimeout)
	defer cancel()
	script := remote.Quote(dir + "/poll.sh")
	command := fmt.Sprintf("[ -f %s ] || { echo %s gone; echo %s done; exit; }; exec sh %s %d %d",
		script, mark, mark, script, offset, limit)
	out, _, err := conn.Run(ctx, "sh -c "+remote.Quote(command), nil)
	if err != nil {
		return nil, err
	}
	p := &progress{}
	err = remote.ParseOutput(out, mark, func(kind, rest string) {
		switch kind {
		case "gone":
			p.Gone = true
		case "unstarted":
			p.Unstarted = true
		case "alive":
			p.Alive = rest == "yes"
		case "size":
			p.Size, _ = strconv.ParseInt(rest, 10, 64)
		}
	}, func(name, data string) {
		if name == "log" {
			p.Log = data
		} else {
			p.Result = data
		}
	})
	return p, err
}

// withdraw keeps an uploaded job from starting and deletes it. It is false when the job may have started, which
// job.sh marks with the same file.
func withdraw(ctx context.Context, conn *remote.Conn, dir string) bool {
	ctx, cancel := context.WithTimeout(ctx, pollTimeout)
	defer cancel()
	d := remote.Quote(dir)
	_, _, err := conn.Run(ctx, "sh -c "+remote.Quote("(set -C; : >"+d+"/started) 2>/dev/null && rm -rf "+d), nil)
	return err == nil
}

// outcome is the result a job left behind.
type outcome struct {
	ExitCode int
	Report   *probe.Report
}

func readOutcome(result, mark string, root bool) (*outcome, error) {
	rep, err := probe.Parse(result, mark)
	if err != nil {
		return nil, err
	}
	rep.Elevated = root
	o := &outcome{ExitCode: -1, Report: rep}
	err = remote.ParseOutput(result, mark, func(kind, rest string) {
		if n, convErr := strconv.Atoi(rest); kind == "code" && convErr == nil {
			o.ExitCode = n
		}
	}, func(string, string) {})
	return o, err
}
