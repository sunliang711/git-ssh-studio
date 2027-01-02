package sshcfg

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"ops-studio/internal/paths"
)

type inspectedHostKey struct {
	result   HostKeyInspectResult
	rawLine  string
	hashHost bool
}

type existingKnownHostEntry struct {
	line        int
	keyType     string
	fingerprint string
}

// InspectHostKey connects non-interactively to alias using a temporary known_hosts file,
// fetches the remote host key and SHA256 fingerprint, and compares it with any local record.
func (r *Reader) InspectHostKey(alias string) (*HostKeyInspectResult, error) {
	inspected, err := r.inspectHostKey(alias)
	if err != nil {
		return nil, err
	}
	res := inspected.result
	return &res, nil
}

// TrustKnownHost verifies that the remote host's current fingerprint still matches ExpectedFingerprint,
// optionally removes any conflicting record, and appends the confirmed key to known_hosts.
func (e *Editor) TrustKnownHost(req TrustKnownHostRequest) (*TrustKnownHostResult, error) {
	alias := strings.TrimSpace(req.Alias)
	expected := strings.TrimSpace(req.ExpectedFingerprint)
	if expected == "" {
		return nil, fmt.Errorf("缺少需要确认的预期指纹")
	}

	reader := e.Reader
	if reader == nil {
		reader = &Reader{Paths: e.Paths}
	}

	knownHostsCleanMu.Lock()
	defer knownHostsCleanMu.Unlock()

	inspected, err := reader.inspectHostKey(alias)
	if err != nil {
		return nil, err
	}
	res := inspected.result
	if res.Fingerprint != expected {
		return nil, fmt.Errorf("远端主机指纹已变化（预期 %s，实际 %s），已中止写入，请重新核对", expected, res.Fingerprint)
	}

	if res.HasExisting && res.ExistingMatch {
		return &TrustKnownHostResult{
			Alias:         res.Alias,
			Target:        res.Target,
			KnownHostFile: res.KnownHostFile,
			DisplayFile:   res.DisplayFile,
			Fingerprint:   res.Fingerprint,
			Replaced:      false,
		}, nil
	}

	replaced := false
	if res.HasExisting && !res.ExistingMatch {
		if !req.Replace {
			return nil, fmt.Errorf("本地 known_hosts 已有不同的旧指纹记录，请确认替换后再写入")
		}
		if out, cleanErr := removeKnownHostEntry(res.KnownHostFile, res.Target); cleanErr != nil {
			return nil, cleanErr
		} else {
			_ = out
			replaced = true
		}
	}

	lineToWrite := inspected.rawLine
	if inspected.hashHost {
		hashed, hashErr := hashKnownHostLine(lineToWrite)
		if hashErr != nil {
			return nil, hashErr
		}
		lineToWrite = hashed
	}

	if err := appendKnownHostLine(res.KnownHostFile, lineToWrite); err != nil {
		return nil, err
	}

	return &TrustKnownHostResult{
		Alias:         res.Alias,
		Target:        res.Target,
		KnownHostFile: res.KnownHostFile,
		DisplayFile:   res.DisplayFile,
		Fingerprint:   res.Fingerprint,
		Replaced:      replaced,
	}, nil
}

func (r *Reader) inspectHostKey(alias string) (*inspectedHostKey, error) {
	resolved, err := r.ResolveHost(alias)
	if err != nil {
		return nil, err
	}
	host := resolved.HostName
	if host == "" {
		host = resolved.Alias
	}
	hostKeyTarget := resolved.Effective["hostkeyalias"]
	if hostKeyTarget == "" {
		hostKeyTarget = host
	}
	port := resolved.Port
	if port == "" {
		port = "22"
	}
	target := formatKnownHostTarget(hostKeyTarget, port)

	targetKH, err := r.resolveTargetKnownHostsFile(resolved)
	if err != nil {
		return nil, err
	}

	tempDir, err := os.MkdirTemp("", "opsctl-hostkey-*")
	if err != nil {
		return nil, fmt.Errorf("创建临时目录失败: %w", err)
	}
	defer func() { _ = os.RemoveAll(tempDir) }()

	tempKH := filepath.Join(tempDir, "known_hosts")
	hasProxy := hasSSHProxy(resolved)

	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()

	args := []string{
		"-o", "BatchMode=yes",
		"-o", "ConnectTimeout=5",
		"-o", "NumberOfPasswordPrompts=0",
		"-o", "ClearAllForwardings=yes",
		"-o", "ForwardAgent=no",
		"-o", "ForwardX11=no",
		"-o", "RemoteCommand=none",
		"-o", "PermitLocalCommand=no",
		"-o", "StrictHostKeyChecking=accept-new",
		"-o", "HashKnownHosts=no",
		"-o", "UserKnownHostsFile=" + tempKH,
		"-o", "GlobalKnownHostsFile=/dev/null",
	}
	if !hasProxy {
		args = append(args,
			"-o", "PreferredAuthentications=none",
			"-o", "IdentityAgent=none",
		)
	}
	args = append(args, resolved.Alias, "true")

	cmd := sshCmdWithConfigContext(ctx, r.Paths.HomeDir, r.Paths.SSHConfig, args...)
	out, sshErr := cmd.CombinedOutput()
	txt := strings.TrimSpace(string(out))

	rawLine, findErr := extractFetchedKnownHostLine(tempKH, target, formatKnownHostTarget(host, port), hasProxy)
	if findErr != nil || rawLine == "" {
		if ctx.Err() == context.DeadlineExceeded {
			return nil, fmt.Errorf("连接 %s 超时，没能拿到主机指纹", resolved.Alias)
		}
		if txt != "" {
			return nil, fmt.Errorf("获取 %s 主机指纹失败: %s", resolved.Alias, firstLines(txt, 3))
		}
		if sshErr != nil {
			return nil, fmt.Errorf("获取 %s 主机指纹失败: %v", resolved.Alias, sshErr)
		}
		return nil, fmt.Errorf("没能从 %s 收到主机指纹", resolved.Alias)
	}

	bits, fp, keyType, err := fingerprintKnownHostLine(tempDir, rawLine)
	if err != nil {
		return nil, err
	}

	res := HostKeyInspectResult{
		Alias:         resolved.Alias,
		Target:        target,
		Host:          hostKeyTarget,
		Port:          port,
		KnownHostFile: targetKH,
		DisplayFile:   r.Paths.CollapseHome(targetKH),
		KeyType:       keyType,
		Bits:          bits,
		Fingerprint:   fp,
		PublicKey:     extractPublicKeyPart(rawLine),
	}

	if existing, ok := inspectExistingKnownHostEntries(tempDir, targetKH, target, fp); ok {
		res.HasExisting = true
		if existing.fingerprint == fp {
			res.ExistingMatch = true
			res.ExistingLine = existing.line
			res.ExistingKeyType = existing.keyType
			res.ExistingFingerprint = existing.fingerprint
		} else {
			res.ExistingLine = existing.line
			res.ExistingKeyType = existing.keyType
			res.ExistingFingerprint = existing.fingerprint
		}
	}

	return &inspectedHostKey{
		result:   res,
		rawLine:  rawLine,
		hashHost: strings.EqualFold(strings.TrimSpace(resolved.Effective["hashknownhosts"]), "yes"),
	}, nil
}

func (r *Reader) resolveTargetKnownHostsFile(resolved *ResolveResult) (string, error) {
	defaultKH := filepath.Join(r.Paths.SSHDir, "known_hosts")
	ukhf := strings.TrimSpace(resolved.Effective["userknownhostsfile"])
	if ukhf == "" {
		return defaultKH, nil
	}
	fields := strings.Fields(ukhf)
	if len(fields) == 0 {
		return defaultKH, nil
	}
	raw := fields[0]
	if strings.EqualFold(raw, "/dev/null") || strings.EqualFold(raw, "none") {
		return "", fmt.Errorf("该主机的 SSH 配置禁用了 known_hosts（UserKnownHostsFile=%s），无法写入指纹", raw)
	}

	// OpenSSH expands "~/" via getpwuid rather than $HOME; redirect to r.Paths.SSHDir under custom home.
	if u, err := user.Current(); err == nil && u.HomeDir != "" && filepath.Clean(u.HomeDir) != filepath.Clean(r.Paths.HomeDir) {
		sysPrefix := filepath.Join(filepath.Clean(u.HomeDir), ".ssh") + string(filepath.Separator)
		if strings.HasPrefix(raw, sysPrefix) {
			raw = filepath.Join(r.Paths.SSHDir, strings.TrimPrefix(raw, sysPrefix))
		}
	}
	return resolveKnownHostsPathForPaths(r.Paths, raw)
}

func resolveKnownHostsPathForPaths(p *paths.Paths, file string) (string, error) {
	defaultKH := filepath.Join(p.SSHDir, "known_hosts")
	file = strings.TrimSpace(file)
	if file == "" {
		return defaultKH, nil
	}
	expanded := filepath.Clean(p.ExpandHome(file))
	if !filepath.IsAbs(expanded) {
		expanded = filepath.Join(p.SSHDir, expanded)
	}
	base := filepath.Base(expanded)
	if !strings.HasPrefix(base, "known_hosts") {
		return "", fmt.Errorf("仅允许操作 known_hosts* 文件: %q", file)
	}
	if !isPathWithinBase(p.HomeDir, expanded) {
		return "", fmt.Errorf("known_hosts 文件路径越界: %q", file)
	}
	return expanded, nil
}

func extractFetchedKnownHostLine(tempKH, target, fallbackTarget string, hasProxy bool) (string, error) {
	data, err := os.ReadFile(tempKH)
	if err != nil || len(strings.TrimSpace(string(data))) == 0 {
		return "", fmt.Errorf("临时 known_hosts 为空")
	}

	for _, candidate := range []string{target, fallbackTarget} {
		if candidate == "" {
			continue
		}
		if entries := lookupKnownHostEntries(tempKH, candidate); len(entries) > 0 {
			return entries[0].rawLine, nil
		}
	}

	var lines []string
	for _, raw := range strings.Split(string(data), "\n") {
		line := strings.TrimSpace(strings.TrimSuffix(raw, "\r"))
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		lines = append(lines, line)
	}
	if len(lines) == 0 {
		return "", fmt.Errorf("未找到有效的主机公钥")
	}
	if hasProxy {
		return lines[len(lines)-1], nil
	}
	return lines[0], nil
}

type lookedUpKnownHost struct {
	line    int
	rawLine string
}

func lookupKnownHostEntries(khFile, target string) []lookedUpKnownHost {
	cmd := exec.Command("ssh-keygen", "-f", khFile, "-F", target)
	out, err := cmd.Output()
	if err != nil {
		return nil
	}
	var entries []lookedUpKnownHost
	pendingLine := 0
	for _, raw := range strings.Split(string(out), "\n") {
		line := strings.TrimSpace(strings.TrimSuffix(raw, "\r"))
		if line == "" {
			continue
		}
		if strings.HasPrefix(line, "#") {
			if idx := strings.LastIndex(line, " line "); idx > 0 {
				if n, err := strconv.Atoi(strings.TrimSpace(line[idx+len(" line "):])); err == nil && n > 0 {
					pendingLine = n
				}
			}
			continue
		}
		entries = append(entries, lookedUpKnownHost{
			line:    pendingLine,
			rawLine: line,
		})
		pendingLine = 0
	}
	return entries
}

func inspectExistingKnownHostEntries(tempDir, khFile, target, fetchedFP string) (existingKnownHostEntry, bool) {
	if _, err := os.Stat(khFile); err != nil {
		return existingKnownHostEntry{}, false
	}
	entries := lookupKnownHostEntries(khFile, target)
	if len(entries) == 0 {
		return existingKnownHostEntry{}, false
	}

	var firstConflict existingKnownHostEntry
	hasConflict := false
	for idx, entry := range entries {
		single := filepath.Join(tempDir, fmt.Sprintf("existing-%d", idx))
		if err := os.WriteFile(single, []byte(entry.rawLine+"\n"), 0o600); err != nil {
			continue
		}
		_, fp, keyType, err := fingerprintKnownHostFile(single)
		if err != nil {
			continue
		}
		cur := existingKnownHostEntry{
			line:        entry.line,
			keyType:     keyType,
			fingerprint: fp,
		}
		if fp == fetchedFP {
			return cur, true
		}
		if !hasConflict {
			firstConflict = cur
			hasConflict = true
		}
	}
	if hasConflict {
		return firstConflict, true
	}
	return existingKnownHostEntry{}, false
}

func fingerprintKnownHostLine(tempDir, rawLine string) (bits int, fingerprint, keyType string, err error) {
	single := filepath.Join(tempDir, "single_known_host")
	if writeErr := os.WriteFile(single, []byte(rawLine+"\n"), 0o600); writeErr != nil {
		return 0, "", "", fmt.Errorf("写入临时公钥文件失败: %w", writeErr)
	}
	return fingerprintKnownHostFile(single)
}

func fingerprintKnownHostFile(file string) (bits int, fingerprint, keyType string, err error) {
	cmd := exec.Command("ssh-keygen", "-l", "-E", "sha256", "-f", file)
	out, cmdErr := cmd.CombinedOutput()
	txt := strings.TrimSpace(string(out))
	if cmdErr != nil {
		return 0, "", "", fmt.Errorf("计算指纹失败: %s", txt)
	}
	for _, raw := range strings.Split(txt, "\n") {
		line := strings.TrimSpace(strings.TrimSuffix(raw, "\r"))
		if line == "" {
			continue
		}
		if b, fp, kt, ok := parseKeygenFingerprintLine(line); ok {
			return b, fp, kt, nil
		}
	}
	return 0, "", "", fmt.Errorf("无法解析 ssh-keygen 指纹输出: %q", txt)
}

func parseKeygenFingerprintLine(line string) (bits int, fingerprint, keyType string, ok bool) {
	fields := strings.Fields(line)
	if len(fields) < 3 {
		return 0, "", "", false
	}
	b, err := strconv.Atoi(fields[0])
	if err != nil {
		return 0, "", "", false
	}
	fp := fields[1]
	if !strings.HasPrefix(fp, "SHA256:") && !strings.HasPrefix(fp, "MD5:") {
		return 0, "", "", false
	}
	last := fields[len(fields)-1]
	if strings.HasPrefix(last, "(") && strings.HasSuffix(last, ")") {
		keyType = strings.TrimSuffix(strings.TrimPrefix(last, "("), ")")
	}
	return b, fp, keyType, true
}

func extractPublicKeyPart(rawLine string) string {
	fields := strings.Fields(rawLine)
	if len(fields) >= 3 {
		return fields[1] + " " + fields[2]
	}
	return rawLine
}

func removeKnownHostEntry(khFile, target string) (string, error) {
	cmd := exec.Command("ssh-keygen", "-f", khFile, "-R", target)
	out, err := cmd.CombinedOutput()
	if err != nil {
		return "", fmt.Errorf("清理 known_hosts 失败: %s", strings.TrimSpace(string(out)))
	}
	return strings.TrimSpace(string(out)), nil
}

func hashKnownHostLine(rawLine string) (string, error) {
	tempDir, err := os.MkdirTemp("", "opsctl-hashkh-*")
	if err != nil {
		return "", fmt.Errorf("创建临时目录失败: %w", err)
	}
	defer func() { _ = os.RemoveAll(tempDir) }()

	tmp := filepath.Join(tempDir, "known_hosts")
	if err := os.WriteFile(tmp, []byte(rawLine+"\n"), 0o600); err != nil {
		return "", err
	}
	cmd := exec.Command("ssh-keygen", "-H", "-f", tmp)
	if out, err := cmd.CombinedOutput(); err != nil {
		return "", fmt.Errorf("哈希 known_hosts 失败: %s", strings.TrimSpace(string(out)))
	}
	hashed, err := os.ReadFile(tmp)
	if err != nil {
		return "", err
	}
	for _, raw := range strings.Split(string(hashed), "\n") {
		line := strings.TrimSpace(strings.TrimSuffix(raw, "\r"))
		if line != "" && !strings.HasPrefix(line, "#") {
			return line, nil
		}
	}
	return "", fmt.Errorf("哈希 known_hosts 后未生成有效记录")
}

func appendKnownHostLine(khFile, rawLine string) error {
	if err := os.MkdirAll(filepath.Dir(khFile), 0o700); err != nil {
		return fmt.Errorf("创建 SSH 目录失败: %w", err)
	}

	prefix := ""
	if data, err := os.ReadFile(khFile); err == nil && len(data) > 0 && data[len(data)-1] != '\n' {
		prefix = "\n"
	}

	f, err := os.OpenFile(khFile, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return fmt.Errorf("打开 known_hosts 失败: %w", err)
	}
	defer f.Close()

	if _, err := f.WriteString(prefix + rawLine + "\n"); err != nil {
		return fmt.Errorf("写入 known_hosts 失败: %w", err)
	}
	return nil
}
