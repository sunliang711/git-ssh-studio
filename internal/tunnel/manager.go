package tunnel

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"git-ssh-studio/internal/paths"
)

const (
	defaultListenBind          = "127.0.0.1"
	defaultServerAliveInterval = 30
	defaultServerAliveCountMax = 3
)

var validTunnelName = regexp.MustCompile(`^[A-Za-z0-9_.-]+$`)

// Manager reads, creates, reconnects, stops, and cleans ~/.ssh/tunnels entries.
type Manager struct {
	Paths *paths.Paths
}

// List returns all tunnels described by *.env files in TunnelDir.
func (m *Manager) List() ([]TunnelInfo, error) {
	entries, err := filepath.Glob(filepath.Join(m.Paths.TunnelDir, "*.env"))
	if err != nil {
		return nil, err
	}
	sort.Strings(entries)
	list := make([]TunnelInfo, 0, len(entries))
	for _, envPath := range entries {
		name := strings.TrimSuffix(filepath.Base(envPath), ".env")
		info, err := m.ReadTunnel(name)
		if err != nil {
			continue
		}
		list = append(list, *info)
	}
	return list, nil
}

// ReadTunnel loads metadata and live socket status for a named tunnel.
func (m *Manager) ReadTunnel(name string) (*TunnelInfo, error) {
	if !validTunnelName.MatchString(name) {
		return nil, fmt.Errorf("无效的隧道名称: %q", name)
	}
	meta, err := readEnvMap(m.metadataPath(name))
	if err != nil {
		return nil, err
	}
	mode := meta["mode"]
	listen := meta["listen"]
	target := meta["target"]
	sshDest := meta["ssh_dest"]
	sshPort := meta["ssh_port"]
	logFile := meta["log_file"]
	if logFile == "" {
		logFile = m.logPath(name)
	}

	status := "stale"
	if m.isRunning(name, sshDest, sshPort) {
		status = "running"
	}
	_, logErr := os.Stat(logFile)

	req := StartRequest{
		Name:                  name,
		Mode:                  mode,
		SSHHost:               sshDest,
		SSHPort:               sshPort,
		Listen:                listen,
		Target:                target,
		IdentityFile:          meta["identity_file"],
		JumpHost:              meta["jump_host"],
		StrictHostKeyChecking: meta["strict_host_key_checking"],
		ServerAliveInterval:   parseIntDefault(meta["server_alive_interval"], defaultServerAliveInterval),
		ServerAliveCountMax:   parseIntDefault(meta["server_alive_count_max"], defaultServerAliveCountMax),
		Verbose:               meta["verbose"] == "1",
	}
	args, flow, _, _, _ := m.buildSSHArgs(req)

	return &TunnelInfo{
		Name:                  name,
		Status:                status,
		Mode:                  mode,
		SSHHost:               sshDest,
		SSHPort:               sshPort,
		Listen:                listen,
		Target:                target,
		Flow:                  flow,
		LogFile:               logFile,
		LogExists:             logErr == nil,
		IdentityFile:          meta["identity_file"],
		JumpHost:              meta["jump_host"],
		StrictHostKeyChecking: meta["strict_host_key_checking"],
		ServerAliveInterval:   meta["server_alive_interval"],
		ServerAliveCountMax:   meta["server_alive_count_max"],
		Verbose:               meta["verbose"] == "1",
		StartedAt:             meta["started_at"],
		CommandPreview:        shellJoin(append([]string{"ssh"}, args...)),
	}, nil
}

// Start creates (or previews with DryRun) a background SSH tunnel compatible with bin/sshTunnel.
func (m *Manager) Start(req StartRequest) (*TunnelInfo, error) {
	if !validTunnelName.MatchString(req.Name) {
		return nil, fmt.Errorf("隧道名称只允许字母、数字、点、下划线和中划线: %q", req.Name)
	}
	args, flow, normListen, normTarget, err := m.buildSSHArgs(req)
	if err != nil {
		return nil, err
	}
	logFile := m.logPath(req.Name)
	preview := shellJoin(append([]string{"ssh"}, args...))

	if req.DryRun {
		return &TunnelInfo{
			Name:           req.Name,
			Status:         "preview",
			Mode:           req.Mode,
			SSHHost:        strings.TrimSpace(req.SSHHost),
			SSHPort:        strings.TrimSpace(req.SSHPort),
			Listen:         normListen,
			Target:         normTarget,
			Flow:           flow,
			LogFile:        logFile,
			CommandPreview: preview,
		}, nil
	}

	if err := os.MkdirAll(m.Paths.TunnelDir, 0o700); err != nil {
		return nil, err
	}
	_ = os.Chmod(m.Paths.TunnelDir, 0o700)

	sock := m.controlPath(req.Name)
	if _, err := os.Stat(sock); err == nil {
		return nil, fmt.Errorf("隧道控制套接字已存在: %s", sock)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "ssh", args...)
	cmd.Env = m.sshEnv()
	if out, err := cmd.CombinedOutput(); err != nil {
		tail, _ := m.ReadLogTail(req.Name, 15)
		msg := strings.TrimSpace(string(out))
		if tail != "" {
			msg = strings.TrimSpace(msg + "\n" + tail)
		}
		if msg == "" {
			msg = err.Error()
		}
		return nil, fmt.Errorf("启动隧道失败: %s", msg)
	}

	if err := m.writeMetadata(req, normListen, normTarget, logFile); err != nil {
		return nil, err
	}
	return m.ReadTunnel(req.Name)
}

// Reconnect restarts a stale tunnel using its saved .env metadata.
func (m *Manager) Reconnect(name string) (*TunnelInfo, error) {
	info, err := m.ReadTunnel(name)
	if err != nil {
		return nil, err
	}
	if info.Status == "running" {
		return info, nil
	}
	sock := m.controlPath(name)
	if err := os.Remove(sock); err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	return m.Start(StartRequest{
		Name:                  info.Name,
		Mode:                  info.Mode,
		SSHHost:               info.SSHHost,
		SSHPort:               info.SSHPort,
		Listen:                info.Listen,
		Target:                info.Target,
		IdentityFile:          info.IdentityFile,
		JumpHost:              info.JumpHost,
		StrictHostKeyChecking: info.StrictHostKeyChecking,
		ServerAliveInterval:   parseIntDefault(info.ServerAliveInterval, defaultServerAliveInterval),
		ServerAliveCountMax:   parseIntDefault(info.ServerAliveCountMax, defaultServerAliveCountMax),
		Verbose:               info.Verbose,
	})
}

// Stop sends `-O exit` to the control socket and removes the .sock and .env files.
func (m *Manager) Stop(name string) error {
	info, err := m.ReadTunnel(name)
	if err != nil {
		return err
	}
	sock := m.controlPath(name)
	args := []string{"-S", sock}
	if info.SSHPort != "" {
		args = append(args, "-p", info.SSHPort)
	}
	args = append(args, "-O", "exit", info.SSHHost)

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "ssh", args...)
	cmd.Env = m.sshEnv()
	if out, err := cmd.CombinedOutput(); err != nil && info.Status == "running" {
		return fmt.Errorf("停止隧道失败: %s", strings.TrimSpace(string(out)))
	}
	_ = os.Remove(sock)
	_ = os.Remove(m.metadataPath(name))
	return nil
}

// Clean removes stale .env and .sock entries whose control sockets are no longer active.
func (m *Manager) Clean() (int, error) {
	list, err := m.List()
	if err != nil {
		return 0, err
	}
	removed := 0
	for _, t := range list {
		if t.Status == "running" {
			continue
		}
		_ = os.Remove(m.controlPath(t.Name))
		_ = os.Remove(m.metadataPath(t.Name))
		removed++
	}
	return removed, nil
}

// ReadLogTail returns the last N lines of a tunnel's log file.
func (m *Manager) ReadLogTail(name string, maxLines int) (string, error) {
	if !validTunnelName.MatchString(name) {
		return "", fmt.Errorf("无效的隧道名称: %q", name)
	}
	if maxLines <= 0 {
		maxLines = 80
	}
	logFile := m.logPath(name)
	if meta, err := readEnvMap(m.metadataPath(name)); err == nil && meta["log_file"] != "" {
		logFile = meta["log_file"]
	}
	raw, err := os.ReadFile(logFile)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return "", nil
		}
		return "", err
	}
	lines := strings.Split(strings.ReplaceAll(string(raw), "\r\n", "\n"), "\n")
	if len(lines) > maxLines {
		lines = lines[len(lines)-maxLines:]
	}
	return strings.TrimSpace(strings.Join(lines, "\n")), nil
}

func (m *Manager) buildSSHArgs(req StartRequest) (args []string, flow, normListen, normTarget string, err error) {
	mode := strings.TrimSpace(req.Mode)
	if mode != "local" && mode != "remote" {
		return nil, "", "", "", fmt.Errorf("不支持的隧道模式: %q", req.Mode)
	}
	sshDest := strings.TrimSpace(req.SSHHost)
	if sshDest == "" || strings.HasPrefix(sshDest, "-") {
		return nil, "", "", "", errors.New("必须指定有效的 SSH 目标主机")
	}

	targetHost, targetPort, err := parseHostPort(req.Target)
	if err != nil {
		return nil, "", "", "", fmt.Errorf("目标端点格式错误 (%s): %w", req.Target, err)
	}
	normTarget = fmt.Sprintf("%s:%d", targetHost, targetPort)

	var listenBind string
	var listenPort int
	if strings.TrimSpace(req.Listen) == "" {
		listenBind = defaultListenBind
		listenPort = targetPort
	} else {
		listenBind, listenPort, err = parseListenEndpoint(req.Listen)
		if err != nil {
			return nil, "", "", "", fmt.Errorf("监听地址格式错误 (%s): %w", req.Listen, err)
		}
	}
	normListen = fmt.Sprintf("%s:%d", listenBind, listenPort)

	interval := req.ServerAliveInterval
	if interval <= 0 {
		interval = defaultServerAliveInterval
	}
	countMax := req.ServerAliveCountMax
	if countMax <= 0 {
		countMax = defaultServerAliveCountMax
	}

	if m.Paths.SSHConfig != "" {
		if _, statErr := os.Stat(m.Paths.SSHConfig); statErr == nil {
			args = append(args, "-F", m.Paths.SSHConfig)
		}
	}
	args = append(args,
		"-o", "ExitOnForwardFailure=yes",
		"-o", fmt.Sprintf("ServerAliveInterval=%d", interval),
		"-o", fmt.Sprintf("ServerAliveCountMax=%d", countMax),
	)
	if p := strings.TrimSpace(req.SSHPort); p != "" {
		portNum, convErr := strconv.Atoi(p)
		if convErr != nil || portNum < 1 || portNum > 65535 {
			return nil, "", "", "", fmt.Errorf("无效的 SSH 端口: %q", p)
		}
		args = append(args, "-p", p)
	}
	if id := strings.TrimSpace(req.IdentityFile); id != "" {
		args = append(args, "-i", m.Paths.ExpandHome(id))
	}
	if j := strings.TrimSpace(req.JumpHost); j != "" {
		args = append(args, "-J", j)
	}
	if s := strings.TrimSpace(req.StrictHostKeyChecking); s != "" {
		args = append(args, "-o", "StrictHostKeyChecking="+s)
	}
	args = append(args, "-E", m.logPath(req.Name))
	if req.Verbose {
		args = append(args, "-v")
	}

	sock := m.controlPath(req.Name)
	args = append(args, "-M", "-S", sock, "-fN")
	forwardArg := fmt.Sprintf("%s:%d:%s:%d", listenBind, listenPort, targetHost, targetPort)
	if mode == "local" {
		args = append(args, "-L", forwardArg)
		flow = fmt.Sprintf("本机 %s -> %s -> %s", normListen, sshDest, normTarget)
	} else {
		args = append(args, "-R", forwardArg)
		flow = fmt.Sprintf("%s %s -> 本机 -> %s", sshDest, normListen, normTarget)
	}
	args = append(args, sshDest)
	return args, flow, normListen, normTarget, nil
}

func (m *Manager) writeMetadata(req StartRequest, listen, target, logFile string) error {
	interval := req.ServerAliveInterval
	if interval <= 0 {
		interval = defaultServerAliveInterval
	}
	countMax := req.ServerAliveCountMax
	if countMax <= 0 {
		countMax = defaultServerAliveCountMax
	}
	verboseStr := "0"
	if req.Verbose {
		verboseStr = "1"
	}
	content := strings.Join([]string{
		"metadata_version=2",
		"name=" + req.Name,
		"mode=" + req.Mode,
		"ssh_dest=" + strings.TrimSpace(req.SSHHost),
		"ssh_port=" + strings.TrimSpace(req.SSHPort),
		"listen=" + listen,
		"target=" + target,
		"log_file=" + logFile,
		"identity_file=" + strings.TrimSpace(req.IdentityFile),
		"jump_host=" + strings.TrimSpace(req.JumpHost),
		"strict_host_key_checking=" + strings.TrimSpace(req.StrictHostKeyChecking),
		fmt.Sprintf("server_alive_interval=%d", interval),
		fmt.Sprintf("server_alive_count_max=%d", countMax),
		"verbose=" + verboseStr,
		"started_at=" + time.Now().Format("2006-01-02T15:04:05-0700"),
		"",
	}, "\n")
	return os.WriteFile(m.metadataPath(req.Name), []byte(content), 0o600)
}

func (m *Manager) isRunning(name, sshDest, sshPort string) bool {
	if sshDest == "" {
		return false
	}
	sock := m.controlPath(name)
	info, err := os.Stat(sock)
	if err != nil || info.Mode()&os.ModeSocket == 0 {
		return false
	}
	args := []string{"-S", sock}
	if sshPort != "" {
		args = append(args, "-p", sshPort)
	}
	args = append(args, "-O", "check", sshDest)
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "ssh", args...)
	cmd.Env = m.sshEnv()
	return cmd.Run() == nil
}

func (m *Manager) controlPath(name string) string {
	return filepath.Join(m.Paths.TunnelDir, name+".sock")
}

func (m *Manager) metadataPath(name string) string {
	return filepath.Join(m.Paths.TunnelDir, name+".env")
}

func (m *Manager) logPath(name string) string {
	return filepath.Join(m.Paths.TunnelDir, name+".log")
}

func (m *Manager) sshEnv() []string {
	env := make([]string, 0, len(os.Environ())+1)
	for _, kv := range os.Environ() {
		if !strings.HasPrefix(kv, "HOME=") {
			env = append(env, kv)
		}
	}
	return append(env, "HOME="+m.Paths.HomeDir)
}

func readEnvMap(path string) (map[string]string, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	res := make(map[string]string)
	scanner := bufio.NewScanner(strings.NewReader(string(raw)))
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		k, v, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		res[strings.TrimSpace(k)] = strings.TrimSpace(v)
	}
	return res, nil
}

func parseListenEndpoint(raw string) (string, int, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", 0, errors.New("不能为空")
	}
	if strings.Count(raw, ":") > 1 {
		return "", 0, errors.New("暂不支持 IPv6 多冒号格式")
	}
	if host, portStr, ok := strings.Cut(raw, ":"); ok {
		if strings.TrimSpace(host) == "" {
			return "", 0, errors.New("绑定地址为空")
		}
		port, err := parsePort(portStr)
		return strings.TrimSpace(host), port, err
	}
	port, err := parsePort(raw)
	return defaultListenBind, port, err
}

func parseHostPort(raw string) (string, int, error) {
	raw = strings.TrimSpace(raw)
	if strings.Count(raw, ":") != 1 {
		return "", 0, errors.New("必须使用 host:port 格式")
	}
	host, portStr, _ := strings.Cut(raw, ":")
	if strings.TrimSpace(host) == "" {
		return "", 0, errors.New("目标主机为空")
	}
	port, err := parsePort(portStr)
	return strings.TrimSpace(host), port, err
}

func parsePort(s string) (int, error) {
	p, err := strconv.Atoi(strings.TrimSpace(s))
	if err != nil || p < 1 || p > 65535 {
		return 0, fmt.Errorf("端口超出 1-65535 范围: %q", s)
	}
	return p, nil
}

func parseIntDefault(s string, def int) int {
	if v, err := strconv.Atoi(strings.TrimSpace(s)); err == nil && v > 0 {
		return v
	}
	return def
}

func shellJoin(args []string) string {
	quoted := make([]string, 0, len(args))
	for _, a := range args {
		if strings.ContainsAny(a, " \t'\"") {
			quoted = append(quoted, fmt.Sprintf("%q", a))
		} else {
			quoted = append(quoted, a)
		}
	}
	return strings.Join(quoted, " ")
}
