package tunnel

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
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

	startTimeout = 20 * time.Second
	// stoppedAtKey marks a tunnel the user stopped on purpose; bin/sshTunnel ignores it.
	stoppedAtKey = "stopped_at"
	timeLayout   = "2006-01-02T15:04:05-0700"
)

var validTunnelName = regexp.MustCompile(`^[A-Za-z0-9_.-]+$`)

// Manager reads, creates, reconnects, stops, and deletes ~/.ssh/tunnels entries.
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
	} else if meta[stoppedAtKey] != "" {
		status = "stopped"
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

// Start saves and starts a background tunnel compatible with bin/sshTunnel. With OriginalName it
// replaces that tunnel, and keeps the old one if the new settings do not connect.
func (m *Manager) Start(req StartRequest) (*TunnelInfo, error) {
	if !validTunnelName.MatchString(req.Name) {
		return nil, errors.New("名称只能用字母、数字、点、下划线和中划线")
	}
	args, flow, normListen, normTarget, err := m.buildSSHArgs(req)
	if err != nil {
		return nil, err
	}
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
			LogFile:        m.logPath(req.Name),
			CommandPreview: shellJoin(append([]string{"ssh"}, args...)),
		}, nil
	}

	if req.Name != req.OriginalName {
		if _, err := os.Stat(m.metadataPath(req.Name)); err == nil {
			return nil, fmt.Errorf("已经有叫 %s 的隧道", req.Name)
		}
	}
	if req.OriginalName == "" {
		return m.launch(req)
	}

	old, err := m.ReadTunnel(req.OriginalName)
	if err != nil {
		return nil, err
	}
	if old.Status == "running" {
		if err := m.disconnect(old); err != nil {
			return nil, err
		}
	}
	info, err := m.launch(req)
	if err != nil {
		if old.Status != "running" {
			return nil, err
		}
		outcome := "，已恢复原来的隧道"
		if _, restoreErr := m.Reconnect(old.Name); restoreErr != nil {
			outcome = "，原来的隧道也没能重新连上"
		}
		reason, detail, _ := strings.Cut(err.Error(), "\n")
		return nil, errors.New(reason + outcome + "\n" + detail)
	}
	if req.Name != req.OriginalName {
		m.removeFiles(req.OriginalName)
	}
	return info, nil
}

// launch runs ssh in the background and saves the metadata once it is connected.
func (m *Manager) launch(req StartRequest) (*TunnelInfo, error) {
	args, _, normListen, normTarget, err := m.buildSSHArgs(req)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(m.Paths.TunnelDir, 0o700); err != nil {
		return nil, err
	}
	_ = os.Chmod(m.Paths.TunnelDir, 0o700)

	sock := m.controlPath(req.Name)
	if m.isRunning(req.Name, strings.TrimSpace(req.SSHHost), strings.TrimSpace(req.SSHPort)) {
		return nil, fmt.Errorf("已经有叫 %s 的隧道在运行", req.Name)
	}
	if err := os.Remove(sock); err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}

	logFile := m.logPath(req.Name)
	var logStart int64
	if st, err := os.Stat(logFile); err == nil {
		logStart = st.Size()
	}
	ctx, cancel := context.WithTimeout(context.Background(), startTimeout)
	defer cancel()
	// There is no terminal to answer prompts here, so fail instead of waiting for input.
	cmd := exec.CommandContext(ctx, "ssh", append([]string{"-o", "BatchMode=yes"}, args...)...)
	cmd.Env = m.sshEnv()
	if out, err := cmd.CombinedOutput(); err != nil {
		output := readFrom(logFile, logStart)
		if logStart == 0 {
			_ = os.Remove(logFile)
		}
		if ctx.Err() != nil {
			return nil, fmt.Errorf("%d 秒内没有连上 %s", int(startTimeout.Seconds()), req.SSHHost)
		}
		detail := strings.TrimSpace(string(out) + "\n" + output)
		if detail == "" {
			detail = err.Error()
		}
		return nil, errors.New(explainFailure(req, detail))
	}

	if err := m.writeMetadata(req, normListen, normTarget, logFile); err != nil {
		return nil, err
	}
	return m.ReadTunnel(req.Name)
}

// explainFailure puts a plain reason in front of the original ssh output.
func explainFailure(req StartRequest, detail string) string {
	reasons := []struct{ match, text string }{
		{"Address already in use", "监听的端口已经被别的程序占用，换一个端口试试"},
		{"remote port forwarding failed", "对方机器上的监听端口打不开，可能已被占用"},
		{"REMOTE HOST IDENTIFICATION HAS CHANGED", "对方的指纹和以前记录的不一样，先到「SSH 主机」页检查指纹"},
		{"Host key verification failed", "还没确认过对方或跳板的指纹，先在终端里 ssh 一次并输入 yes"},
		{"Permission denied", "登录被拒绝，检查用户名和密钥"},
		{"Could not resolve hostname", "找不到这台主机，检查名字或地址"},
		{"Connection refused", "对方拒绝连接，检查地址和端口"},
		{"timed out", "连接超时，检查网络或 VPN"},
	}
	for _, r := range reasons {
		if strings.Contains(detail, r.match) {
			return r.text + "\n" + detail
		}
	}
	return fmt.Sprintf("没有连上 %s\n%s", req.SSHHost, detail)
}

func readFrom(path string, offset int64) string {
	f, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer f.Close()
	raw, _ := io.ReadAll(io.NewSectionReader(f, offset, 8<<10))
	return string(raw)
}

// Reconnect starts a stopped or dropped tunnel using its saved .env metadata.
func (m *Manager) Reconnect(name string) (*TunnelInfo, error) {
	info, err := m.ReadTunnel(name)
	if err != nil {
		return nil, err
	}
	if info.Status == "running" {
		return info, nil
	}
	return m.launch(StartRequest{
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

// Stop closes a running tunnel and keeps its settings, so it can be started again later.
func (m *Manager) Stop(name string) error {
	info, err := m.ReadTunnel(name)
	if err != nil {
		return err
	}
	if info.Status == "stopped" {
		return nil
	}
	if info.Status == "running" {
		if err := m.disconnect(info); err != nil {
			return err
		}
	}
	f, err := os.OpenFile(m.metadataPath(name), os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer f.Close()
	_, err = fmt.Fprintf(f, "%s=%s\n", stoppedAtKey, time.Now().Format(timeLayout))
	return err
}

// Delete stops a tunnel if needed and removes its settings and log.
func (m *Manager) Delete(name string) error {
	info, err := m.ReadTunnel(name)
	if err != nil {
		return err
	}
	if info.Status == "running" {
		if err := m.disconnect(info); err != nil {
			return err
		}
	}
	m.removeFiles(name)
	return nil
}

// disconnect asks the ssh process behind the control socket to exit.
func (m *Manager) disconnect(info *TunnelInfo) error {
	sock := m.controlPath(info.Name)
	args := []string{"-S", sock}
	if info.SSHPort != "" {
		args = append(args, "-p", info.SSHPort)
	}
	args = append(args, "-O", "exit", info.SSHHost)

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "ssh", args...)
	cmd.Env = m.sshEnv()
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("停止隧道失败: %s", strings.TrimSpace(string(out)))
	}
	_ = os.Remove(sock)
	return nil
}

func (m *Manager) removeFiles(name string) {
	_ = os.Remove(m.controlPath(name))
	_ = os.Remove(m.metadataPath(name))
	_ = os.Remove(m.logPath(name))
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
		"started_at=" + time.Now().Format(timeLayout),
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
