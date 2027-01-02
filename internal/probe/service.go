package probe

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"time"

	"ops-studio/internal/paths"
	"ops-studio/internal/remote"
	"ops-studio/internal/safefs"
	"ops-studio/internal/sshcfg"
)

const maxConcurrent = 6

// Host holds the facts of a computer. Whatever could not be read is left out.
type Host struct {
	System          string `json:"system,omitempty"`
	OS              string `json:"os,omitempty"`
	Kernel          string `json:"kernel,omitempty"`
	Arch            string `json:"arch,omitempty"`
	UptimeSeconds   *int64 `json:"uptime_seconds,omitempty"`
	CPUs            *int64 `json:"cpus,omitempty"`
	MemoryTotal     *int64 `json:"memory_total,omitempty"`
	MemoryAvailable *int64 `json:"memory_available,omitempty"`
	DiskTotal       *int64 `json:"disk_total,omitempty"`
	DiskFree        *int64 `json:"disk_free,omitempty"`
	Container       *bool  `json:"container,omitempty"`
	User            string `json:"user,omitempty"`
	// SSHClientIP is this computer as the other side sees it.
	SSHClientIP string `json:"ssh_client_ip,omitempty"`
	// MachineID tells when a name starts to lead to another computer. Cloned machines may share it.
	MachineID string `json:"machine_id,omitempty"`
}

// Failure is why the latest attempt did not get through.
type Failure struct {
	Kind    remote.Failure `json:"kind"`
	Message string         `json:"message"`
	At      time.Time      `json:"at"`
}

// Status is what is known about a computer. After a failure it still holds the last good result.
type Status struct {
	Alias     string           `json:"alias"`
	ProbedAt  *time.Time       `json:"probed_at,omitempty"`
	Host      *Host            `json:"host,omitempty"`
	Privilege remote.Privilege `json:"privilege,omitempty"`
	// Elevated tells whether the values that need root were read as root.
	Elevated bool `json:"elevated"`
	// Tools holds what the probes of the tools reported, by tool.
	Tools   map[string]*Result `json:"tools,omitempty"`
	Failure *Failure           `json:"failure,omitempty"`
	// SudoError answers the password of this request only and is not saved.
	SudoError string `json:"sudo_error,omitempty"`
}

// Service probes computers and remembers the results.
type Service struct {
	Paths *paths.Paths
	// Tools are the probes to run besides the common one.
	Tools []Script

	slots chan struct{}
	// saving serialises changes to the files, which a rename touches as well.
	saving sync.Mutex
	// reread holds when the state of a tool was last read after an action, by alias and tool.
	reread map[[2]string]time.Time
}

// NewService returns a service that probes a few computers at a time.
func NewService(p *paths.Paths) *Service {
	return &Service{Paths: p, slots: make(chan struct{}, maxConcurrent), reread: make(map[[2]string]time.Time)}
}

// Probe connects to a host and reads its state. The sudo password is optional and is not kept. A host that
// cannot be read is not an error: the status says so.
func (s *Service) Probe(ctx context.Context, alias, sudoPassword string) (*Status, error) {
	alias, err := sshcfg.ValidateAlias(alias)
	if err != nil {
		return nil, err
	}
	select {
	case s.slots <- struct{}{}:
		defer func() { <-s.slots }()
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	probes := append([]Script{Common}, s.Tools...)
	// The probes run one after the other, and a slow one must not cost the results of the others.
	limit := overhead
	for _, p := range probes {
		limit += p.Timeout
	}
	// Once connected, finish and save the result even if the page is closed.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), limit)
	defer cancel()
	began := time.Now()
	rep, err := runProbes(ctx, s.Dial(ctx, alias), probes, sudoPassword)

	s.saving.Lock()
	defer s.saving.Unlock()
	now := time.Now()
	status := &Status{Alias: alias}
	var failure *remote.Error
	switch {
	case errors.As(err, &failure):
		if status, err = s.load(alias); err != nil {
			return nil, err
		}
		msg := failure.Message
		if failure.Kind == remote.Unsupported {
			if rosHost, ok := probeRouterOS(ctx, s.Dial(ctx, alias)); ok {
				status.Host = rosHost
				status.ProbedAt = &now
				status.Tools = nil
				msg = fmt.Sprintf("检测到 %s，暂不支持 Linux 远程工具（请到「RouterOS 脚本」页面管理）", rosHost.OS)
			}
		}
		status.Failure = &Failure{Kind: failure.Kind, Message: msg, At: now}
	case err != nil:
		return nil, err
	default:
		status.ProbedAt, status.Privilege, status.Elevated = &now, rep.Privilege, rep.Elevated
		common := rep.Results[commonID]
		if common == nil {
			return nil, errors.New("对方没有返回基本信息")
		}
		status.Host = hostFacts(common.Values)
		delete(rep.Results, commonID)
		status.Tools = rep.Results
		// A job that ended in the meantime has left a later state than the one read here.
		old, err := s.load(alias)
		if err != nil {
			return nil, err
		}
		for id, r := range old.Tools {
			if status.Tools[id] != nil && s.reread[[2]string{alias, id}].After(began) {
				status.Tools[id] = r
			}
		}
	}
	if err := s.save(status); err != nil {
		return nil, err
	}
	if rep != nil {
		status.SudoError = rep.SudoError
	}
	return status, nil
}

// Dial prepares a connection that is shared with the probes.
func (s *Service) Dial(ctx context.Context, alias string) *remote.Conn {
	return remote.Dial(ctx, alias, filepath.Join(s.Paths.StateDir, "ssh"))
}

func probeRouterOS(ctx context.Context, conn *remote.Conn) (*Host, bool) {
	probeCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	out, _, err := conn.Run(probeCtx, "/system resource print", nil)
	if err != nil {
		return nil, false
	}
	res, ok := remote.ParseRouterOSResource(out)
	if !ok {
		return nil, false
	}
	return &Host{
		System:          "RouterOS",
		OS:              res.DisplayOS(),
		Arch:            res.Arch,
		UptimeSeconds:   res.UptimeSeconds,
		CPUs:            res.CPUs,
		MemoryTotal:     res.MemoryTotal,
		MemoryAvailable: res.MemoryAvailable,
		DiskTotal:       res.DiskTotal,
		DiskFree:        res.DiskFree,
	}, true
}

func hostFacts(values map[string]string) *Host {
	number := func(key string) *int64 {
		n, err := strconv.ParseInt(values[key], 10, 64)
		if err != nil || n < 0 {
			return nil
		}
		return &n
	}
	h := &Host{
		System: values["system"], OS: values["os"], Kernel: values["kernel"], Arch: values["arch"],
		UptimeSeconds: number("uptime"), CPUs: number("cpus"),
		MemoryTotal: number("memory_total"), MemoryAvailable: number("memory_available"),
		DiskTotal: number("disk_total"), DiskFree: number("disk_free"),
		User: values["user"], SSHClientIP: values["ssh_client_ip"], MachineID: values["machine_id"],
	}
	if container, err := strconv.ParseBool(values["container"]); err == nil {
		h.Container = &container
	}
	return h
}

// UpdateTool saves the state of a tool that was read after an action, so that the next look at the host shows it.
func (s *Service) UpdateTool(alias, tool string, result *Result) error {
	s.saving.Lock()
	defer s.saving.Unlock()
	status, err := s.load(alias)
	if err != nil || status.ProbedAt == nil {
		return err
	}
	if status.Tools == nil {
		status.Tools = make(map[string]*Result)
	}
	status.Tools[tool] = result
	s.reread[[2]string{alias, tool}] = time.Now()
	return s.save(status)
}

// Cached returns what is known about a host without connecting to it.
func (s *Service) Cached(alias string) (*Status, error) {
	alias, err := sshcfg.ValidateAlias(alias)
	if err != nil {
		return nil, err
	}
	s.saving.Lock()
	defer s.saving.Unlock()
	return s.load(alias)
}

// FollowRename keeps the saved status of a host whose SSH name changed.
func (s *Service) FollowRename(from []string, to string) error {
	to, err := sshcfg.ValidateAlias(to)
	if err != nil {
		return err
	}
	s.saving.Lock()
	defer s.saving.Unlock()
	for _, old := range from {
		if old, err = sshcfg.ValidateAlias(old); err != nil || old == to {
			continue
		}
		if _, err := os.Stat(s.file(old)); err != nil {
			continue
		}
		status, err := s.load(old)
		if err != nil {
			return err
		}
		status.Alias = to
		if err := s.save(status); err != nil {
			return err
		}
		return os.Remove(s.file(old))
	}
	return nil
}

// Forget deletes the saved status of a host.
func (s *Service) Forget(alias string) error {
	alias, err := sshcfg.ValidateAlias(alias)
	if err != nil {
		return err
	}
	s.saving.Lock()
	defer s.saving.Unlock()
	if err := os.Remove(s.file(alias)); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}

func (s *Service) file(alias string) string {
	return filepath.Join(s.Paths.StateDir, "status", alias+".json")
}

func (s *Service) load(alias string) (*Status, error) {
	status := &Status{Alias: alias}
	raw, err := os.ReadFile(s.file(alias))
	if errors.Is(err, fs.ErrNotExist) {
		return status, nil
	}
	if err != nil {
		return nil, fmt.Errorf("读取 %s 的状态失败: %w", alias, err)
	}
	// The file only saves a connection, so a damaged one counts as never probed.
	if json.Unmarshal(raw, status) != nil || status.Alias != alias {
		return &Status{Alias: alias}, nil
	}
	return status, nil
}

func (s *Service) save(status *Status) error {
	data, err := json.MarshalIndent(status, "", "  ")
	if err != nil {
		return err
	}
	file := s.file(status.Alias)
	if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
		return fmt.Errorf("创建目录失败: %w", err)
	}
	if err := safefs.WriteFileAtomic(file, append(data, '\n'), 0o600); err != nil {
		return fmt.Errorf("保存 %s 的状态失败: %w", status.Alias, err)
	}
	return nil
}
