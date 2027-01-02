// Package jobs changes remote computers with the tools: it previews an action, runs it apart from the SSH
// connection, follows it, checks the outcome and keeps a record.
package jobs

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"

	"ops-studio/internal/safefs"
	"ops-studio/internal/tools"
)

// State is where a job stands.
type State string

// A job goes through the first three states and ends in one of the others.
const (
	Preparing   State = "preparing"
	Running     State = "running"
	Verifying   State = "verifying"
	Succeeded   State = "succeeded"
	Unverified  State = "unverified"
	Failed      State = "failed"
	Interrupted State = "interrupted"
)

// Active reports whether a job in this state has not ended.
func (s State) Active() bool { return s == Preparing || s == Running || s == Verifying }

// Job is the record of one action on one computer.
type Job struct {
	ID          string `json:"id"`
	Host        string `json:"host"`
	Tool        string `json:"tool"`
	ToolTitle   string `json:"tool_title"`
	Action      string `json:"action"`
	ActionTitle string `json:"action_title"`
	Risk        string `json:"risk"`
	State       State  `json:"state"`
	// Error says why the job did not succeed, Notice what is going on while it is active.
	Error  string `json:"error,omitempty"`
	Notice string `json:"notice,omitempty"`

	// Input holds the parameters and the chosen row. Secrets only show that they were given.
	Input    []Value        `json:"input"`
	Commands []string       `json:"commands"`
	Files    []FileHash     `json:"files"`
	Revision tools.Revision `json:"revision"`

	CreatedAt      time.Time  `json:"created_at"`
	FinishedAt     *time.Time `json:"finished_at,omitempty"`
	TimeoutSeconds int        `json:"timeout_seconds"`
	ExitCode       *int       `json:"exit_code,omitempty"`

	// Changes compares the state before and after, Checks says whether the outcome is the expected one.
	Changes []Change       `json:"changes"`
	Checks  []tools.Result `json:"checks"`

	LogSize      int64 `json:"log_size"`
	LogTruncated bool  `json:"log_truncated"`
}

// Value is an input with its label.
type Value struct {
	Label string     `json:"label"`
	Type  tools.Type `json:"type"`
	Value string     `json:"value"`
}

// Change is a value before and after, or what it is going to be.
type Change struct {
	Label  string     `json:"label"`
	Type   tools.Type `json:"type"`
	Before string     `json:"before"`
	After  string     `json:"after"`
}

// FileHash identifies the content of a file that ran.
type FileHash struct {
	Name   string `json:"name"`
	SHA256 string `json:"sha256"`
}

// follow is what it takes to pick up a job after a restart. It is deleted when the job ends, and holds no secrets.
type follow struct {
	Dir       string            `json:"dir"`
	Mark      string            `json:"mark"`
	MachineID string            `json:"machine_id"`
	Manifest  string            `json:"manifest"`
	Params    map[string]string `json:"params"`
	Row       map[string]string `json:"row,omitempty"`
	Before    map[string]string `json:"before"`
}

const (
	recordFile = "job.json"
	followFile = "follow.json"
	logFile    = "output.log"
	lockFile   = "lock"
	// maxLog limits what is kept of the output of one job.
	maxLog = 10 << 20
)

var idPattern = regexp.MustCompile(`^[0-9]{8}-[0-9]{6}-[0-9a-f]{6}$`)

// store keeps every job in a folder of its own.
type store struct{ dir string }

func (s store) path(id, name string) string { return filepath.Join(s.dir, id, name) }

func (s store) write(id, name string, v any) error {
	data, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Join(s.dir, id), 0o700); err != nil {
		return fmt.Errorf("创建目录失败: %w", err)
	}
	if err := safefs.WriteFileAtomic(s.path(id, name), append(data, '\n'), 0o600); err != nil {
		return fmt.Errorf("保存执行记录失败: %w", err)
	}
	return nil
}

var errNoJob = errors.New("没有这条执行记录")

func (s store) job(id string) (*Job, error) {
	if !idPattern.MatchString(id) {
		return nil, errNoJob
	}
	raw, err := os.ReadFile(s.path(id, recordFile))
	if errors.Is(err, fs.ErrNotExist) {
		return nil, errNoJob
	}
	if err != nil {
		return nil, fmt.Errorf("读取执行记录失败: %w", err)
	}
	j := &Job{}
	if err := json.Unmarshal(raw, j); err != nil || j.ID != id {
		return nil, fmt.Errorf("执行记录 %s 已损坏", id)
	}
	return j, nil
}

// list returns all readable jobs, the latest first.
func (s store) list() ([]*Job, error) {
	entries, err := os.ReadDir(s.dir)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, fmt.Errorf("读取执行记录失败: %w", err)
	}
	jobs := []*Job{}
	for _, e := range entries {
		if j, err := s.job(e.Name()); err == nil {
			jobs = append(jobs, j)
		}
	}
	slices.SortFunc(jobs, func(a, b *Job) int { return strings.Compare(b.ID, a.ID) })
	return jobs, nil
}

func (s store) follow(id string) (*follow, error) {
	raw, err := os.ReadFile(s.path(id, followFile))
	if err != nil {
		return nil, err
	}
	f := &follow{}
	return f, json.Unmarshal(raw, f)
}

// lock makes one process responsible for a job. It is given up when the process ends.
func (s store) lock(id string) (release func(), ok bool) { return lock(s.path(id, lockFile)) }

// lockMachine keeps other processes from changing the same computer.
func (s store) lockMachine(machine string) (release func(), ok bool) {
	sum := sha256.Sum256([]byte(machine))
	return lock(s.path("machines", hex.EncodeToString(sum[:8])))
}

func lock(file string) (release func(), ok bool) {
	if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
		return nil, false
	}
	f, err := os.OpenFile(file, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, false
	}
	if err := syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		_ = f.Close()
		return nil, false
	}
	return func() { _ = f.Close() }, true
}

func (s store) appendLog(id, text string) error {
	f, err := os.OpenFile(s.path(id, logFile), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return err
	}
	_, err = f.WriteString(text)
	return errors.Join(err, f.Close())
}

// LogPart is a piece of the output of a job.
type LogPart struct {
	Text string `json:"text"`
	// Next is the offset to continue from.
	Next int64 `json:"next"`
	// More tells that there is more to read right away.
	More bool `json:"more"`
}

func (s store) readLog(id string, offset int64, ended bool) (*LogPart, error) {
	if offset < 0 {
		return nil, errors.New("offset 无效")
	}
	f, err := os.Open(s.path(id, logFile))
	if errors.Is(err, fs.ErrNotExist) {
		return &LogPart{Next: offset}, nil
	}
	if err != nil {
		return nil, err
	}
	defer func() { _ = f.Close() }()
	info, err := f.Stat()
	if err != nil {
		return nil, err
	}
	buf := make([]byte, pollLimit)
	n, err := f.ReadAt(buf, offset)
	if n == 0 {
		_ = err // the end of the file, or an offset beyond it
		return &LogPart{Next: offset}, nil
	}
	buf = buf[:n]
	// Keep a character that is cut in two for the next part.
	if !ended || offset+int64(n) < info.Size() {
		for cut := 1; cut < utf8.UTFMax && cut <= len(buf); cut++ {
			if tail := buf[len(buf)-cut:]; utf8.RuneStart(tail[0]) {
				if !utf8.FullRune(tail) {
					buf = buf[:len(buf)-cut]
				}
				break
			}
		}
	}
	next := offset + int64(len(buf))
	return &LogPart{Text: strings.ToValidUTF8(string(buf), "�"), Next: next, More: len(buf) > 0 && next < info.Size()}, nil
}
