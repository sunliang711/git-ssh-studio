package sshcfg

import (
	"context"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

func sshCmdWithConfig(homeDir, sshConfig string, args ...string) *exec.Cmd {
	full := make([]string, 0, len(args)+2)
	if sshConfig != "" {
		full = append(full, "-F", sshConfig)
	}
	full = append(full, args...)
	cmd := exec.Command("ssh", full...)
	if homeDir != "" {
		env := make([]string, 0, len(os.Environ())+1)
		for _, kv := range os.Environ() {
			if !strings.HasPrefix(kv, "HOME=") {
				env = append(env, kv)
			}
		}
		env = append(env, "HOME="+homeDir)
		cmd.Env = env
	}
	return cmd
}

// ProbeHost checks TCP reachability and performs a non-interactive BatchMode SSH check.
func (r *Reader) ProbeHost(alias string) (*ProbeResult, error) {
	resolved, err := r.ResolveHost(alias)
	if err != nil {
		return nil, err
	}
	host := resolved.HostName
	if host == "" {
		host = alias
	}
	port := resolved.Port
	if port == "" {
		port = "22"
	}
	addr := net.JoinHostPort(host, port)

	res := &ProbeResult{
		Alias:      alias,
		ResolvedTo: addr,
	}

	// Skip raw TCP dial if ProxyCommand / ProxyJump is in use (e.g. OrbStack or jump host).
	if resolved.ProxyJump == "" && resolved.Effective["proxycommand"] == "" {
		start := time.Now()
		conn, dialErr := net.DialTimeout("tcp", addr, 3*time.Second)
		res.TCPMillis = time.Since(start).Milliseconds()
		if dialErr != nil {
			res.Message = fmt.Sprintf("TCP 连接失败 (%s): %v", addr, dialErr)
			return res, nil
		}
		_ = conn.Close()
		res.TCPReachable = true
	} else {
		res.TCPReachable = true
	}

	// Non-interactive SSH auth check with strict timeout.
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "ssh",
		"-F", r.Paths.SSHConfig,
		"-o", "BatchMode=yes",
		"-o", "ConnectTimeout=5",
		"-o", "NumberOfPasswordPrompts=0",
		alias,
		"true",
	)
	out, sshErr := cmd.CombinedOutput()
	txt := strings.TrimSpace(string(out))

	// Check known_hosts separately using ssh-keygen -F.
	res.KnownHostOK = r.HasKnownHost(host, port)

	if sshErr == nil {
		res.SSHAuthOK = true
		res.Message = "SSH 免密认证与连通性正常"
		return res, nil
	}
	// GitLab/GitHub SSH servers reject shell execution ("Hi ... You've successfully authenticated" or "Welcome to GitLab").
	if strings.Contains(txt, "successfully authenticated") || strings.Contains(txt, "Welcome to GitLab") {
		res.SSHAuthOK = true
		res.Message = "Git SSH 认证成功（服务端禁用交互 Shell 属正常现象）"
		return res, nil
	}
	if strings.Contains(txt, "Host key verification failed") || strings.Contains(txt, "REMOTE HOST IDENTIFICATION HAS CHANGED") {
		res.KnownHostOK = false
		res.Message = "known_hosts 主机指纹冲突，建议清理后重试"
		return res, nil
	}
	if txt == "" {
		txt = sshErr.Error()
	}
	res.Message = txt
	return res, nil
}

// HasKnownHost checks whether host (or [host]:port) exists in ~/.ssh/known_hosts.
func (r *Reader) HasKnownHost(host, port string) bool {
	kh := filepath.Join(r.Paths.SSHDir, "known_hosts")
	target := host
	if port != "" && port != "22" {
		target = fmt.Sprintf("[%s]:%s", host, port)
	}
	cmd := exec.Command("ssh-keygen", "-f", kh, "-F", target)
	out, err := cmd.Output()
	return err == nil && len(strings.TrimSpace(string(out))) > 0
}

// CleanKnownHost removes a host entry from ~/.ssh/known_hosts using ssh-keygen -R.
func (e *Editor) CleanKnownHost(host, port string) (string, error) {
	host = strings.TrimSpace(host)
	if host == "" || strings.ContainsAny(host, " \t\r\n") {
		return "", fmt.Errorf("无效的 known_hosts 目标: %q", host)
	}
	kh := filepath.Join(e.Paths.SSHDir, "known_hosts")
	target := host
	if port != "" && port != "22" {
		target = fmt.Sprintf("[%s]:%s", host, port)
	}
	cmd := exec.Command("ssh-keygen", "-f", kh, "-R", target)
	out, err := cmd.CombinedOutput()
	if err != nil {
		return "", fmt.Errorf("清理 known_hosts 失败: %s", strings.TrimSpace(string(out)))
	}
	return strings.TrimSpace(string(out)), nil
}
