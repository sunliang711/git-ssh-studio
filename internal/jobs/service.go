package jobs

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"ops-studio/internal/paths"
	"ops-studio/internal/probe"
	"ops-studio/internal/remote"
	"ops-studio/internal/sshcfg"
	"ops-studio/internal/tools"
)

const (
	planLifetime = 10 * time.Minute
	// giveUpAfter is how long a computer may be out of reach before its job counts as lost.
	giveUpAfter = 24 * time.Hour
	// startGrace is how long a job may take to start.
	startGrace = 30 * time.Second
)

// Codes of errors that the page can do something about.
const (
	CodePasswordRequired = "password_required"
	CodeSudoFailed       = "sudo_failed"
	CodeChanged          = "changed"
	CodeBusy             = "busy"
	CodeConfirm          = "confirm"
)

// Error is a refusal with a code.
type Error struct {
	Code    string
	Message string
}

func (e *Error) Error() string { return e.Message }

// Service plans and runs actions.
type Service struct {
	Probe *probe.Service
	Tools *tools.Catalog

	store    store
	cacheDir string
	now      func() time.Time
	// wait is the pause between looks at a running job, retry the longest one while the computer cannot be reached.
	wait, retry time.Duration

	mu    sync.Mutex
	plans map[string]*plan
	// busy maps a computer to the job or plan that is using it.
	busy map[string]string
	// locks tell other processes about the computers in use.
	locks map[string]func()
	// active holds the jobs this process follows.
	active map[string]*Job
	done   sync.WaitGroup
}

// NewService returns a service that keeps its records in the state folder.
func NewService(p *paths.Paths, pr *probe.Service, catalog *tools.Catalog) *Service {
	return &Service{
		Probe: pr, Tools: catalog, store: store{dir: filepath.Join(p.StateDir, "jobs")},
		cacheDir: filepath.Join(p.StateDir, "cache"),
		now:      time.Now, wait: time.Second, retry: 30 * time.Second,
		plans: make(map[string]*plan), busy: make(map[string]string), locks: make(map[string]func()), active: make(map[string]*Job),
	}
}

// plan is a previewed action with everything that it depends on.
type plan struct {
	work
	id        string
	host      string
	machine   string
	params    map[string]string
	row       map[string]string
	guards    map[string]string
	warnings  []tools.Issue
	values    map[string]string
	privilege remote.Privilege
	expires   time.Time
}

// Request describes an action to preview. Row holds the ID columns of the chosen row.
type Request struct {
	Host         string            `json:"host"`
	Tool         string            `json:"tool"`
	Action       string            `json:"action"`
	Params       map[string]string `json:"params"`
	Row          map[string]string `json:"row"`
	SudoPassword string            `json:"sudo_password"`
}

// Plan is what the page shows before an action is confirmed.
type Plan struct {
	// ID is empty when the action must not run. Issues or the preview say why.
	ID        string         `json:"id,omitempty"`
	ExpiresAt time.Time      `json:"expires_at"`
	Host      string         `json:"host"`
	Risk      string         `json:"risk"`
	Warning   string         `json:"warning,omitempty"`
	Issues    []tools.Issue  `json:"issues"`
	Input     []Value        `json:"input"`
	Changes   []Change       `json:"changes"`
	Commands  []string       `json:"commands"`
	Files     []FileHash     `json:"files"`
	Preview   *previewResult `json:"preview,omitempty"`
	// NeedsPassword tells that running it takes the sudo password once more.
	NeedsPassword bool `json:"needs_password"`
}

// look reads the state of a computer with the rights that an action needs.
func (s *Service) look(ctx context.Context, host, password string, t *tools.Tool, a *tools.Action) (*probe.Status, error) {
	status, err := s.Probe.Probe(ctx, host, password)
	if err != nil {
		return nil, err
	}
	switch {
	case status.Failure != nil:
		return nil, errors.New(status.Failure.Message)
	case a.Root && !status.Elevated && status.SudoError != "":
		return nil, &Error{CodeSudoFailed, status.SudoError}
	case a.Root && !status.Elevated && status.Privilege == remote.PrivilegePassword:
		return nil, &Error{CodePasswordRequired, "需要输入 sudo 密码"}
	case a.Root && !status.Elevated:
		return nil, errors.New("这个用户没有管理员权限，不能执行")
	}
	result := status.Tools[t.ID]
	if result == nil {
		return nil, errors.New("没有读到这个工具的状态")
	}
	if len(result.Missing) > 0 {
		return nil, fmt.Errorf("这台机器缺少命令: %s", strings.Join(result.Missing, "、"))
	}
	if result.Error != "" {
		return nil, fmt.Errorf("读取状态失败: %s", result.Error)
	}
	return status, nil
}

func machineOf(status *probe.Status) string {
	if status.Host != nil && status.Host.MachineID != "" {
		return status.Host.MachineID
	}
	return "alias:" + status.Alias
}

// CreatePlan reads the state of the computer and previews an action, without changing anything.
func (s *Service) CreatePlan(ctx context.Context, req Request) (*Plan, error) {
	host, err := sshcfg.ValidateAlias(req.Host)
	if err != nil {
		return nil, err
	}
	t := s.Tools.Tool(req.Tool)
	if t == nil {
		return nil, fmt.Errorf("没有工具 %q", req.Tool)
	}
	a := t.Action(req.Action)
	if a == nil {
		return nil, fmt.Errorf("工具 %s 没有动作 %q", t.Title, req.Action)
	}
	params, err := a.ReadParams(req.Params)
	if err != nil {
		return nil, err
	}
	status, err := s.look(ctx, host, req.SudoPassword, t, a)
	if err != nil {
		return nil, err
	}
	env := tools.Env{State: status.State(t.ID), Params: params}
	if a.Row != "" {
		if env.Row = t.Table(a.Row).FindRow(env.Tables[a.Row], req.Row); env.Row == nil {
			return nil, &Error{CodeChanged, "选中的这一行已经不在了，请刷新后再试"}
		}
	}
	p := &plan{
		work: work{tool: t, action: a}, host: host, machine: machineOf(status), params: params, row: env.Row,
		guards: t.Guards(a, env), warnings: t.Check(a, env),
		values: env.Values, privilege: status.Privilege, expires: s.now().Add(planLifetime),
	}
	if p.run, p.shown, err = a.Commands(params, env.Row); err != nil {
		return nil, err
	}
	view := p.view()
	if slices.ContainsFunc(p.warnings, func(i tools.Issue) bool { return i.Level == tools.LevelBlock }) {
		return view, nil
	}
	var dockerPrep *dockerPrepared
	if t.ID == "docker" && a.ID == "install" {
		if dockerPrep, err = prepareDockerPlan(ctx, s.cacheDir, env.Values, params); err != nil {
			return nil, err
		}
		p.prepare = dockerPrep.fetch
	}
	if a.Preview != nil {
		if view.Preview, err = p.preview(ctx, s.Probe.Dial(ctx, host), req.SudoPassword); err != nil {
			return nil, err
		}
		if view.Preview.ExitCode != 0 {
			return view, nil
		}
		if dockerPrep != nil {
			view.Preview.Output = dockerPrep.summary + "\n" + view.Preview.Output
		}
	}
	if dockerPrep != nil {
		for i := range view.Input {
			if view.Input[i].Label == "Docker 版本" {
				view.Input[i].Value = dockerPrep.resolvedVersion
			}
		}
	}
	if p.id, err = randomHex(16); err != nil {
		return nil, err
	}
	view.ID = p.id
	s.mu.Lock()
	defer s.mu.Unlock()
	maps.DeleteFunc(s.plans, func(_ string, old *plan) bool { return s.now().After(old.expires) })
	s.plans[p.id] = p
	return view, nil
}

func (p *plan) view() *Plan {
	v := &Plan{
		ExpiresAt: p.expires, Host: p.host, Risk: p.action.Risk, Warning: p.action.Warning, Issues: p.warnings,
		Input: p.input(), Changes: p.changes(), Commands: p.commands(), Files: p.hashes(),
		NeedsPassword: p.action.Root && p.privilege == remote.PrivilegePassword,
	}
	if v.Issues == nil {
		v.Issues = []tools.Issue{}
	}
	return v
}

func (p *plan) commands() []string {
	out := []string{}
	for i := range p.shown {
		out = append(out, p.commandLine(i, nil))
	}
	return out
}

func (p *plan) hashes() []FileHash {
	out := []FileHash{}
	for _, name := range p.tool.Files {
		sum := sha256.Sum256([]byte(p.tool.Contents[name]))
		out = append(out, FileHash{Name: name, SHA256: hex.EncodeToString(sum[:])})
	}
	return out
}

// input lists the chosen row and the parameters for people to read.
func (p *plan) input() []Value {
	out := []Value{}
	if p.action.Row != "" {
		table := p.tool.Table(p.action.Row)
		for _, key := range table.ID {
			c := table.Column(key)
			out = append(out, Value{Label: c.Label, Type: c.Type, Value: p.row[key]})
		}
	}
	for i := range p.action.Params {
		param := &p.action.Params[i]
		v := p.params[param.Name]
		if param.Secret && v != "" {
			v = "已填写"
		}
		for _, o := range param.Options {
			if o.Value == v && o.Label != "" {
				v = o.Label
			}
		}
		out = append(out, Value{Label: param.Label, Type: param.Type, Value: v})
	}
	return out
}

// changes lists the parameters that have a current value.
func (p *plan) changes() []Change {
	out := []Change{}
	for i := range p.action.Params {
		if param := &p.action.Params[i]; param.Current != "" {
			out = append(out, Change{Label: param.Label, Type: param.Type, Before: p.values[param.Current], After: p.params[param.Name]})
		}
	}
	return out
}

func randomHex(n int) (string, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

// Start runs a plan. It first reads the state once more and refuses when it is not the one of the preview. A plan
// runs at most once, but a wrong password or a missing confirmation does not use it up.
func (s *Service) Start(ctx context.Context, planID, confirm, password string) (*Job, error) {
	s.mu.Lock()
	p := s.plans[planID]
	if p == nil || s.now().After(p.expires) {
		delete(s.plans, planID)
		s.mu.Unlock()
		return nil, &Error{CodeChanged, "预览已经失效，请重新预览"}
	}
	if p.action.Risk == tools.RiskDanger && confirm != p.host {
		s.mu.Unlock()
		return nil, &Error{CodeConfirm, fmt.Sprintf("请输入主机名 %s 确认", p.host)}
	}
	if s.busy[p.machine] != "" {
		s.mu.Unlock()
		return nil, &Error{CodeBusy, "这台机器正在执行另一个任务，请等它结束后再试"}
	}
	unlock, ok := s.store.lockMachine(p.machine)
	if !ok {
		s.mu.Unlock()
		return nil, &Error{CodeBusy, "另一个 opsctl 正在这台机器上执行任务，请等它结束后再试"}
	}
	s.busy[p.machine], s.locks[p.machine] = planID, unlock
	s.mu.Unlock()
	started := false
	defer func() {
		if !started {
			s.release(p.machine)
		}
	}()

	if err := s.recheck(ctx, p, password); err != nil {
		var refused *Error
		// Only a question of the password leaves the preview valid.
		if !errors.As(err, &refused) || (refused.Code != CodePasswordRequired && refused.Code != CodeSudoFailed) {
			s.drop(planID)
		}
		return nil, err
	}
	s.drop(planID)

	id, err := randomHex(3)
	if err != nil {
		return nil, err
	}
	mark, err := remote.NewMark()
	if err != nil {
		return nil, err
	}
	job := &Job{
		ID: s.now().Format("20060102-150405-") + id, Host: p.host, Tool: p.tool.ID, ToolTitle: p.tool.Title,
		Action: p.action.ID, ActionTitle: p.action.Title, Risk: p.action.Risk, State: Preparing,
		Input: p.input(), Commands: p.commands(), Files: p.hashes(), CreatedAt: s.now(),
		TimeoutSeconds: int(p.action.Timeout.Duration(10 * time.Minute).Seconds()),
		Changes:        []Change{}, Checks: []tools.Result{},
	}
	f := &follow{
		Mark: mark, MachineID: p.machine, Manifest: p.tool.Manifest, Params: maps.Clone(p.params), Row: p.row, Before: p.values,
	}
	for i := range p.action.Params {
		if param := &p.action.Params[i]; param.Secret {
			delete(f.Params, param.Name)
		}
	}
	// Another process that looks for unfinished jobs must not find one without an owner.
	release, ok := s.store.lock(job.ID)
	if !ok {
		return nil, errors.New("无法锁定执行记录")
	}
	if err := errors.Join(s.store.write(job.ID, followFile, f), s.store.write(job.ID, recordFile, job)); err != nil {
		release()
		return nil, err
	}
	started = true
	view := *job
	s.adopt(job, p.machine)
	s.done.Go(func() {
		defer release()
		defer s.release(p.machine)
		// The job goes on without the request that started it.
		s.begin(context.WithoutCancel(ctx), job.ID, &p.work, f, password)
	})
	return &view, nil
}

// recheck compares the computer with what the preview saw.
func (s *Service) recheck(ctx context.Context, p *plan, password string) error {
	status, err := s.look(ctx, p.host, password, p.tool, p.action)
	if err != nil {
		return err
	}
	if machineOf(status) != p.machine {
		return &Error{CodeChanged, fmt.Sprintf("%s 现在连到了另一台机器，没有执行", p.host)}
	}
	env := tools.Env{State: status.State(p.tool.ID), Params: p.params}
	if p.action.Row != "" {
		if env.Row = p.tool.Table(p.action.Row).FindRow(env.Tables[p.action.Row], p.row); env.Row == nil {
			return &Error{CodeChanged, "选中的这一行已经不在了，没有执行"}
		}
	}
	for _, issue := range p.tool.Check(p.action, env) {
		if issue.Level == tools.LevelBlock {
			return &Error{CodeChanged, "没有执行: " + issue.Message}
		}
		if !slices.ContainsFunc(p.warnings, func(w tools.Issue) bool { return w.Message == issue.Message }) {
			return &Error{CodeChanged, "没有执行，预览之后出现了新情况: " + issue.Message}
		}
	}
	if !maps.Equal(p.tool.Guards(p.action, env), p.guards) {
		return &Error{CodeChanged, "预览之后状态变了，没有执行，请重新预览"}
	}
	return nil
}

func (s *Service) drop(planID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.plans, planID)
}

func (s *Service) release(machine string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.busy, machine)
	if unlock := s.locks[machine]; unlock != nil {
		unlock()
		delete(s.locks, machine)
	}
}

func (s *Service) adopt(job *Job, machine string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.busy[machine] = job.ID
	s.active[job.ID] = job
}

// edit changes and saves a job that this process follows.
func (s *Service) edit(id string, change func(*Job)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	job := s.active[id]
	change(job)
	if err := s.store.write(id, recordFile, job); err != nil {
		job.Notice = err.Error()
	}
	if !job.State.Active() {
		delete(s.active, id)
		_ = os.Remove(s.store.path(id, followFile))
		_ = os.Remove(s.store.path(id, lockFile))
	}
}

func (s *Service) finish(id string, state State, message string) {
	now := s.now()
	s.edit(id, func(j *Job) { j.State, j.Error, j.Notice, j.FinishedAt = state, message, "", &now })
}

func (s *Service) hostOf(id string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.active[id].Host
}

// begin uploads and starts a job, and then follows it.
func (s *Service) begin(ctx context.Context, id string, w *work, f *follow, password string) {
	host := s.hostOf(id)
	conn := s.Probe.Dial(ctx, host)
	if !w.action.Root {
		password = ""
	}
	if w.prepare != nil {
		extraInline, extraPaths, prepErr := w.prepare(ctx)
		if prepErr != nil {
			s.finish(id, Failed, "没有执行，准备安装包失败: "+prepErr.Error())
			return
		}
		w.extraInline = extraInline
		w.extraPaths = extraPaths
	}
	dir, err := w.upload(ctx, conn, f.Mark, unitOf(id))
	if err != nil {
		s.finish(id, Failed, "没有执行，上传失败: "+err.Error())
		return
	}
	f.Dir = dir
	if err := s.store.write(id, followFile, f); err != nil {
		s.remove(ctx, conn, dir)
		s.finish(id, Failed, "没有执行: "+err.Error())
		return
	}
	err = launch(ctx, conn, dir, f.Mark, password)
	var lost *remote.Error
	if err != nil && !errors.As(err, &lost) {
		// Ask the computer whether it started after all.
		if p, pollErr := poll(ctx, conn, dir, f.Mark, 0, 0); pollErr == nil && p.Unstarted && withdraw(ctx, conn, dir) {
			s.finish(id, Failed, "没有执行: "+err.Error())
			return
		}
	}
	s.follow(ctx, id, w.tool, w.action, f)
}

func unitOf(id string) string { return "opsctl-" + id }

func (s *Service) remove(ctx context.Context, conn *remote.Conn, dir string) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	conn.Remove(ctx, dir)
}

// follow copies the output of a running job until it ends, however often the connection breaks.
func (s *Service) follow(ctx context.Context, id string, t *tools.Tool, a *tools.Action, f *follow) {
	s.edit(id, func(j *Job) { j.State = Running })
	host := s.hostOf(id)
	conn := s.Probe.Dial(ctx, host)
	began, contact, pause := s.now(), s.now(), s.wait
	for {
		if now := s.hostOf(id); now != host {
			host, conn = now, s.Probe.Dial(ctx, now)
		}
		offset, full := s.logPosition(id)
		p, err := poll(ctx, conn, f.Dir, f.Mark, offset, min(pollLimit, max(0, maxLog-offset)))
		if err != nil {
			if s.now().Sub(contact) > giveUpAfter {
				s.finish(id, Interrupted, "一天都没有连上这台机器，结果未知。请重新读取状态")
				return
			}
			s.edit(id, func(j *Job) { j.Notice = "暂时连不上，任务在对方机器上继续运行: " + err.Error() })
			pause = min(pause*2, s.retry)
			time.Sleep(pause)
			continue
		}
		contact, pause = s.now(), s.wait
		if p.Log != "" && !full {
			if err := s.store.appendLog(id, p.Log); err != nil {
				s.edit(id, func(j *Job) { j.Notice = "保存输出失败: " + err.Error() })
				time.Sleep(s.retry)
				continue
			}
		}
		stored, full := s.logPosition(id)
		s.edit(id, func(j *Job) {
			j.Notice, j.LogSize = "", stored
			j.LogTruncated = full && p.Size > stored
		})
		if !full && stored < p.Size {
			continue
		}
		switch {
		case p.Result != "":
			s.conclude(id, t, a, f, p.Result)
			s.remove(ctx, conn, f.Dir)
			return
		case p.Gone:
			s.finish(id, Interrupted, "对方机器上的任务文件不见了，可能重启过，结果未知。请重新读取状态")
			return
		case p.Unstarted && !p.Alive && s.now().Sub(began) < startGrace:
		case p.Unstarted && !p.Alive && withdraw(ctx, conn, f.Dir):
			s.finish(id, Failed, "没有执行，任务没有启动")
			return
		case p.Unstarted && !p.Alive && s.now().Sub(began) < 2*startGrace:
		case !p.Alive:
			s.remove(ctx, conn, f.Dir)
			s.finish(id, Interrupted, "任务中途停止，没有留下结果。请重新读取状态")
			return
		}
		time.Sleep(pause)
	}
}

func (s *Service) logPosition(id string) (size int64, full bool) {
	if info, err := os.Stat(s.store.path(id, logFile)); err == nil {
		size = info.Size()
	}
	return size, size >= maxLog
}

// conclude compares the outcome with what the manifest expects.
func (s *Service) conclude(id string, t *tools.Tool, a *tools.Action, f *follow, result string) {
	s.edit(id, func(j *Job) { j.State = Verifying })
	o, err := readOutcome(result, f.Mark, a.Root)
	if err != nil {
		s.finish(id, Interrupted, "任务已经结束，但是读不出结果: "+err.Error())
		return
	}
	after := o.Report.State(t.ID)
	checks := t.Verify(a, tools.Env{Params: f.Params, Row: f.Row}, after)
	if r := o.Report.Results[t.ID]; r != nil && r.Error == "" {
		_ = s.Probe.UpdateTool(s.hostOf(id), t.ID, r)
	}
	s.edit(id, func(j *Job) {
		j.ExitCode, j.Checks = &o.ExitCode, checks
		if j.Checks == nil {
			j.Checks = []tools.Result{}
		}
		j.Changes = []Change{}
		for _, field := range t.Status.Fields {
			j.Changes = append(j.Changes, Change{
				Label: field.Label, Type: field.Type, Before: f.Before[field.Key], After: after.Values[field.Key],
			})
		}
	})
	switch {
	case o.ExitCode != 0:
		s.finish(id, Failed, fmt.Sprintf("脚本返回错误，退出码 %d", o.ExitCode))
	case slices.ContainsFunc(checks, func(r tools.Result) bool { return !r.Passed }):
		s.finish(id, Unverified, "脚本执行成功，但是状态和预期不一样")
	default:
		s.finish(id, Succeeded, "")
	}
}

// Resume picks up the jobs that an earlier process left unfinished.
func (s *Service) Resume(ctx context.Context) error {
	jobs, err := s.store.list()
	if err != nil {
		return err
	}
	for _, job := range jobs {
		if !job.State.Active() {
			continue
		}
		release, ok := s.store.lock(job.ID)
		if !ok {
			continue // another opsctl follows it
		}
		// It may have ended between reading the list and getting the lock.
		if job, err = s.store.job(job.ID); err != nil || !job.State.Active() {
			release()
			continue
		}
		f, err := s.store.follow(job.ID)
		var t *tools.Tool
		if err == nil {
			t, err = tools.Parse(f.Manifest)
		}
		machine := "alias:" + job.Host
		if err == nil {
			machine = f.MachineID
		}
		s.adopt(job, machine)
		// A job that runs already is followed even if another process uses the computer for a new one.
		if unlock, ok := s.store.lockMachine(machine); ok {
			s.mu.Lock()
			s.locks[machine] = unlock
			s.mu.Unlock()
		}
		if err != nil || f.Dir == "" || t.Action(job.Action) == nil {
			state, message := Failed, "没有执行，opsctl 在启动任务之前退出了"
			if err != nil {
				state, message = Interrupted, "执行记录不完整，结果未知。请重新读取状态"
			}
			s.finish(job.ID, state, message)
			s.release(machine)
			release()
			continue
		}
		s.done.Go(func() {
			defer release()
			defer s.release(machine)
			s.follow(ctx, job.ID, t, t.Action(job.Action), f)
		})
	}
	return nil
}

// Jobs returns all records, the latest first.
func (s *Service) Jobs() ([]*Job, error) { return s.store.list() }

// Job returns one record.
func (s *Service) Job(id string) (*Job, error) { return s.store.job(id) }

// Log returns the output of a job from an offset on.
func (s *Service) Log(id string, offset int64) (*LogPart, error) {
	job, err := s.store.job(id)
	if err != nil {
		return nil, err
	}
	return s.store.readLog(id, offset, !job.State.Active())
}

// Delete removes the record of a job that has ended.
func (s *Service) Delete(id string) error {
	job, err := s.store.job(id)
	if err != nil {
		return err
	}
	if job.State.Active() {
		return errors.New("任务还没有结束，不能删除")
	}
	return os.RemoveAll(filepath.Join(s.store.dir, id))
}

// FollowRename keeps the records of a host whose SSH name changed, and the connection of its running jobs.
func (s *Service) FollowRename(from []string, to string) error {
	to, err := sshcfg.ValidateAlias(to)
	if err != nil {
		return err
	}
	jobs, err := s.store.list()
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, job := range jobs {
		if !slices.Contains(from, job.Host) || job.Host == to {
			continue
		}
		if active := s.active[job.ID]; active != nil {
			job = active
		} else if job, err = s.store.job(job.ID); err != nil {
			continue // it was deleted after the list was read
		}
		job.Host = to
		if err := s.store.write(job.ID, recordFile, job); err != nil {
			return err
		}
	}
	for id, p := range s.plans {
		if slices.Contains(from, p.host) {
			delete(s.plans, id)
		}
	}
	return nil
}
