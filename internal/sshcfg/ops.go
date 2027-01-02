package sshcfg

import (
	"context"
	"fmt"
	"net"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"ops-studio/internal/remote"
)

func sshCmdWithConfig(homeDir, sshConfig string, args ...string) *exec.Cmd {
	return sshCmdWithConfigContext(context.Background(), homeDir, sshConfig, args...)
}

func sshCmdWithConfigContext(ctx context.Context, homeDir, sshConfig string, args ...string) *exec.Cmd {
	full := make([]string, 0, len(args)+2)
	if sshConfig != "" {
		full = append(full, "-F", sshConfig)
	}
	full = append(full, args...)
	cmd := exec.CommandContext(ctx, "ssh", full...)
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
	hostKeyTarget := resolved.Effective["hostkeyalias"]
	if hostKeyTarget == "" {
		hostKeyTarget = host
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
	if !hasSSHProxy(resolved) {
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

	// Non-interactive SSH auth check with strict timeout, also inspecting the remote OS in the same session.
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
	defer cancel()
	const osProbeCmd = `sh -c 'uname -s; if [ -r /etc/os-release ]; then . /etc/os-release; printf "%s\n" "${PRETTY_NAME:-$NAME}"; elif command -v sw_vers >/dev/null 2>&1; then printf "macOS %s\n" "$(sw_vers -productVersion)"; fi'`
	probeArgs := []string{
		"-o", "BatchMode=yes",
		"-o", "ConnectTimeout=5",
		"-o", "NumberOfPasswordPrompts=0",
	}
	probeArgs = append(probeArgs, r.knownHostsOverrideArgs(resolved)...)
	probeArgs = append(probeArgs, alias, osProbeCmd)
	cmd := sshCmdWithConfigContext(ctx, r.Paths.HomeDir, r.Paths.SSHConfig, probeArgs...)
	out, sshErr := cmd.CombinedOutput()
	txt := strings.TrimSpace(string(out))

	// Check known_hosts separately using ssh-keygen -F.
	targetKH, khErr := r.resolveTargetKnownHostsFile(resolved)
	if khErr == nil {
		res.KnownHostOK = r.HasKnownHostInFile(hostKeyTarget, port, targetKH)
	} else {
		res.KnownHostOK = r.HasKnownHost(hostKeyTarget, port)
	}

	if isRouterOSCommandOutput(txt) {
		res.SSHAuthOK = true
		res.Unsupported = true
		res.RemoteOS = "RouterOS"
		res.Message = "非标准 Linux Shell（RouterOS），SSH 登录正常但不支持远程工具"
		rosCtx, rosCancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer rosCancel()
		rosArgs := append([]string{"-o", "BatchMode=yes", "-o", "ConnectTimeout=5", "-o", "NumberOfPasswordPrompts=0"}, r.knownHostsOverrideArgs(resolved)...)
		rosArgs = append(rosArgs, alias, "/system resource print")
		if rosOut, rosErr := sshCmdWithConfigContext(rosCtx, r.Paths.HomeDir, r.Paths.SSHConfig, rosArgs...).CombinedOutput(); rosErr == nil {
			if parsed, ok := remote.ParseRouterOSResource(string(rosOut)); ok {
				res.RemoteOS = parsed.DisplayOS()
				res.Message = fmt.Sprintf("检测到 %s，SSH 登录正常，但不支持 Linux 远程工具", parsed.DisplayOS())
			}
		}
		return res, nil
	}
	if sshErr == nil {
		res.SSHAuthOK = true
		res.RemoteOS = parsePOSIXProbeOS(txt)
		res.Message = "SSH 免密认证与连通性正常"
		return res, nil
	}
	// GitLab/GitHub SSH servers reject shell execution ("Hi ... You've successfully authenticated" or "Welcome to GitLab").
	if strings.Contains(txt, "successfully authenticated") || strings.Contains(txt, "Welcome to GitLab") {
		res.SSHAuthOK = true
		res.Unsupported = true
		res.RemoteOS = "Git 服务"
		res.Message = "Git SSH 认证成功（服务端禁用交互 Shell 属正常现象）"
		return res, nil
	}
	defaultKH := filepath.Join(r.Paths.SSHDir, "known_hosts")
	if conflict, ok := parseKnownHostConflict(txt, hostKeyTarget, port, defaultKH); ok {
		res.KnownHostOK = false
		res.KnownHostConflict = true
		res.KnownHostTarget = conflict.Target
		res.KnownHostFile = conflict.KnownHostFile
		res.KnownHostLine = conflict.Line
		res.OffendingKeyType = conflict.KeyType
		res.RemoteFingerprint = conflict.RemoteFingerprint
		res.Message = "known_hosts 主机指纹冲突，建议清理后重试"
		return res, nil
	}
	if strings.Contains(txt, "Host key verification failed") {
		hadKnownHost := res.KnownHostOK
		res.KnownHostOK = false
		if hadKnownHost {
			res.Message = "known_hosts 主机指纹校验失败，建议检查后重试"
		} else {
			res.Message = "known_hosts 尚无该主机指纹记录（BatchMode 无法交互确认）"
		}
		return res, nil
	}
	if txt == "" {
		txt = sshErr.Error()
	}
	res.Message = txt
	return res, nil
}

func isRouterOSCommandOutput(txt string) bool {
	return strings.Contains(txt, "bad command name") ||
		strings.Contains(txt, "syntax error (line 1 column ") ||
		strings.Contains(txt, "expected end of command (line 1 column ")
}

func parsePOSIXProbeOS(out string) string {
	var lines []string
	for _, raw := range strings.Split(out, "\n") {
		line := strings.TrimSpace(strings.TrimSuffix(raw, "\r"))
		if line != "" {
			lines = append(lines, line)
		}
	}
	if len(lines) == 0 {
		return ""
	}
	if lines[0] != "Linux" && lines[0] != "Darwin" {
		return ""
	}
	if len(lines) >= 2 {
		return lines[1]
	}
	return lines[0]
}

const maxKnownHostScanWorkers = 32

type knownHostScanTarget struct {
	primaryAlias  string
	aliases       []string
	connectHost   string
	hostKeyTarget string
	port          string
	hasProxy      bool
	khArgs        []string
}

type knownHostProbeOutcome struct {
	conflict         *KnownHostConflict
	unreachableAlias string
}

func runWorkerPool(total, maxWorkers int, fn func(idx int)) {
	if total <= 0 {
		return
	}
	workers := total
	if workers > maxWorkers {
		workers = maxWorkers
	}
	jobs := make(chan int, total)
	for i := 0; i < total; i++ {
		jobs <- i
	}
	close(jobs)

	var wg sync.WaitGroup
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for idx := range jobs {
				fn(idx)
			}
		}()
	}
	wg.Wait()
}

func (r *Reader) probeKnownHostTarget(t knownHostScanTarget, defaultKH string) knownHostProbeOutcome {
	if !t.hasProxy {
		conn, dialErr := net.DialTimeout("tcp", net.JoinHostPort(t.connectHost, t.port), 2*time.Second)
		if dialErr != nil {
			return knownHostProbeOutcome{unreachableAlias: t.primaryAlias}
		}
		_ = conn.Close()
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	args := []string{
		"-o", "BatchMode=yes",
		"-o", "ConnectTimeout=3",
		"-o", "NumberOfPasswordPrompts=0",
		"-o", "StrictHostKeyChecking=yes",
	}
	if !t.hasProxy {
		args = append(args,
			"-o", "PreferredAuthentications=none",
			"-o", "IdentityAgent=none",
		)
	}
	args = append(args, t.khArgs...)
	args = append(args, t.primaryAlias, "true")

	cmd := sshCmdWithConfigContext(ctx, r.Paths.HomeDir, r.Paths.SSHConfig, args...)
	out, _ := cmd.CombinedOutput()
	txt := strings.TrimSpace(string(out))

	if conflict, ok := parseKnownHostConflict(txt, t.hostKeyTarget, t.port, defaultKH); ok {
		conflict.Aliases = append([]string(nil), t.aliases...)
		conflict.DisplayFile = r.Paths.CollapseHome(conflict.KnownHostFile)
		conflict.Detail = formatConflictDetail(conflict)
		return knownHostProbeOutcome{conflict: &conflict}
	}

	if ctx.Err() == context.DeadlineExceeded || isUnreachableSSHOutput(txt) {
		return knownHostProbeOutcome{unreachableAlias: t.primaryAlias}
	}
	return knownHostProbeOutcome{}
}

// ScanKnownHostConflicts resolves and probes configured SSH hosts concurrently to find known_hosts fingerprint conflicts.
func (r *Reader) ScanKnownHostConflicts() (*KnownHostScanResult, error) {
	start := time.Now()
	ov, err := r.Overview()
	if err != nil {
		return nil, err
	}

	seenAlias := make(map[string]bool)
	var aliases []string
	for _, h := range ov.Hosts {
		if h.Kind != "host" || h.PrimaryAlias == "" || h.PrimaryAlias == "*" || strings.ContainsAny(h.PrimaryAlias, "*?") {
			continue
		}
		if seenAlias[h.PrimaryAlias] {
			continue
		}
		seenAlias[h.PrimaryAlias] = true
		aliases = append(aliases, h.PrimaryAlias)
	}

	res := &KnownHostScanResult{
		ScannedHosts: len(aliases),
		Conflicts:    []KnownHostConflict{},
	}
	if len(aliases) == 0 {
		res.DurationMs = time.Since(start).Milliseconds()
		return res, nil
	}

	type resolvedEntry struct {
		res *ResolveResult
		err error
	}
	resolvedList := make([]resolvedEntry, len(aliases))
	runWorkerPool(len(aliases), maxKnownHostScanWorkers, func(idx int) {
		resolved, resErr := r.ResolveHost(aliases[idx])
		resolvedList[idx] = resolvedEntry{res: resolved, err: resErr}
	})

	targetIndex := make(map[string]int)
	var targets []knownHostScanTarget
	for idx, alias := range aliases {
		entry := resolvedList[idx]
		if entry.err != nil {
			res.Skipped++
			continue
		}
		resolved := entry.res
		ukhf := strings.TrimSpace(resolved.Effective["userknownhostsfile"])
		if strings.EqualFold(ukhf, "/dev/null") || strings.EqualFold(ukhf, "none") {
			res.Skipped++
			continue
		}
		connectHost := resolved.HostName
		if connectHost == "" {
			connectHost = alias
		}
		hostKeyTarget := resolved.Effective["hostkeyalias"]
		if hostKeyTarget == "" {
			hostKeyTarget = connectHost
		}
		port := resolved.Port
		if port == "" {
			port = "22"
		}
		proxyJump := resolved.ProxyJump
		proxyCmd := resolved.Effective["proxycommand"]
		hasProxy := hasSSHProxy(resolved)

		dedupKey := strings.Join([]string{connectHost, port, hostKeyTarget, proxyJump, proxyCmd, ukhf}, "\x00")
		if existingIdx, exists := targetIndex[dedupKey]; exists {
			targets[existingIdx].aliases = append(targets[existingIdx].aliases, alias)
			continue
		}
		targetIndex[dedupKey] = len(targets)
		targets = append(targets, knownHostScanTarget{
			primaryAlias:  alias,
			aliases:       []string{alias},
			connectHost:   connectHost,
			hostKeyTarget: hostKeyTarget,
			port:          port,
			hasProxy:      hasProxy,
			khArgs:        r.knownHostsOverrideArgs(resolved),
		})
	}

	res.CheckedTargets = len(targets)
	if len(targets) == 0 {
		res.DurationMs = time.Since(start).Milliseconds()
		return res, nil
	}

	defaultKH := filepath.Join(r.Paths.SSHDir, "known_hosts")
	outcomes := make([]knownHostProbeOutcome, len(targets))
	runWorkerPool(len(targets), maxKnownHostScanWorkers, func(idx int) {
		outcomes[idx] = r.probeKnownHostTarget(targets[idx], defaultKH)
	})

	for _, out := range outcomes {
		if out.conflict != nil {
			res.Conflicts = append(res.Conflicts, *out.conflict)
		}
		if out.unreachableAlias != "" {
			res.Unreachable++
			res.UnreachableAliases = append(res.UnreachableAliases, out.unreachableAlias)
		}
	}

	sort.Slice(res.Conflicts, func(i, j int) bool {
		if res.Conflicts[i].Target != res.Conflicts[j].Target {
			return res.Conflicts[i].Target < res.Conflicts[j].Target
		}
		return res.Conflicts[i].KnownHostFile < res.Conflicts[j].KnownHostFile
	})
	sort.Strings(res.UnreachableAliases)
	res.DurationMs = time.Since(start).Milliseconds()
	return res, nil
}

// HasKnownHost checks whether host (or [host]:port) exists in ~/.ssh/known_hosts.
func (r *Reader) HasKnownHost(host, port string) bool {
	return r.HasKnownHostInFile(host, port, "")
}

// HasKnownHostInFile checks whether host (or [host]:port) exists in the specified known_hosts file (or ~/.ssh/known_hosts when empty).
func (r *Reader) HasKnownHostInFile(host, port, file string) bool {
	kh := filepath.Join(r.Paths.SSHDir, "known_hosts")
	if strings.TrimSpace(file) != "" {
		kh = file
	}
	target := formatKnownHostTarget(host, port)
	cmd := exec.Command("ssh-keygen", "-f", kh, "-F", target)
	out, err := cmd.Output()
	return err == nil && len(strings.TrimSpace(string(out))) > 0
}

// CleanKnownHost removes a host entry from ~/.ssh/known_hosts using ssh-keygen -R.
func (e *Editor) CleanKnownHost(host, port string) (string, error) {
	return e.CleanKnownHostInFile(host, port, "")
}

// knownHostsCleanMu serializes ssh-keygen -R calls because OpenSSH backs up the
// target via link(known_hosts, known_hosts.old), which races with "File exists"
// when multiple cleanups run concurrently on the same file.
var knownHostsCleanMu sync.Mutex

// CleanKnownHostInFile removes a host entry from the specified known_hosts file (or ~/.ssh/known_hosts when empty).
func (e *Editor) CleanKnownHostInFile(host, port, file string) (string, error) {
	host = strings.TrimSpace(host)
	port = strings.TrimSpace(port)
	if host == "" || strings.HasPrefix(host, "-") || strings.ContainsAny(host, " \t\r\n") {
		return "", fmt.Errorf("无效的 known_hosts 目标: %q", host)
	}
	if strings.HasPrefix(port, "-") || strings.ContainsAny(port, " \t\r\n") {
		return "", fmt.Errorf("无效的 known_hosts 端口: %q", port)
	}
	kh, err := resolveKnownHostsPathForPaths(e.Paths, file)
	if err != nil {
		return "", err
	}
	target := formatKnownHostTarget(host, port)
	knownHostsCleanMu.Lock()
	defer knownHostsCleanMu.Unlock()
	return removeKnownHostEntry(kh, target)
}

func isPathWithinBase(baseDir, targetPath string) bool {
	if baseDir == "" {
		return false
	}
	baseReal, err1 := filepath.EvalSymlinks(baseDir)
	if err1 != nil {
		baseReal = filepath.Clean(baseDir)
	}
	targetDirReal, err2 := filepath.EvalSymlinks(filepath.Dir(targetPath))
	if err2 != nil {
		targetDirReal = filepath.Dir(filepath.Clean(targetPath))
	}
	targetReal := filepath.Join(targetDirReal, filepath.Base(targetPath))
	rel, err := filepath.Rel(baseReal, targetReal)
	if err != nil {
		return false
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

func (r *Reader) knownHostsOverrideArgs(resolved *ResolveResult) []string {
	u, err := user.Current()
	if err != nil || u.HomeDir == "" || filepath.Clean(u.HomeDir) == filepath.Clean(r.Paths.HomeDir) {
		return nil
	}
	// OpenSSH expands "~/" via getpwuid rather than $HOME; when running with a custom home
	// directory (e.g. --home or tests), redirect default known_hosts paths to r.Paths.SSHDir.
	sysPrefix := filepath.Join(filepath.Clean(u.HomeDir), ".ssh") + string(filepath.Separator)
	ukhf := strings.TrimSpace(resolved.Effective["userknownhostsfile"])
	if ukhf == "" || strings.Contains(ukhf, sysPrefix) {
		return []string{
			"-o", "UserKnownHostsFile=" + filepath.Join(r.Paths.SSHDir, "known_hosts"),
			"-o", "GlobalKnownHostsFile=/dev/null",
		}
	}
	return nil
}

func hasSSHProxy(resolved *ResolveResult) bool {
	pj := strings.TrimSpace(resolved.ProxyJump)
	if pj != "" && !strings.EqualFold(pj, "none") {
		return true
	}
	pc := strings.TrimSpace(resolved.Effective["proxycommand"])
	return pc != "" && !strings.EqualFold(pc, "none")
}

func formatKnownHostTarget(host, port string) string {
	host = strings.TrimSpace(host)
	port = strings.TrimSpace(port)
	if strings.HasPrefix(host, "[") && strings.Contains(host, "]:") {
		return host
	}
	if port != "" && port != "22" {
		return fmt.Sprintf("[%s]:%s", host, port)
	}
	return host
}

func splitKnownHostTarget(target, defaultPort string) (string, string) {
	if defaultPort == "" {
		defaultPort = "22"
	}
	if strings.HasPrefix(target, "[") {
		if idx := strings.LastIndex(target, "]:"); idx > 1 {
			return target[1:idx], target[idx+2:]
		}
	}
	return target, defaultPort
}

func parseKnownHostConflict(txt, fallbackHost, fallbackPort, defaultFile string) (KnownHostConflict, bool) {
	isConflict := strings.Contains(txt, "REMOTE HOST IDENTIFICATION HAS CHANGED") ||
		strings.Contains(txt, "has changed and you have requested strict checking") ||
		(strings.Contains(txt, "Offending ") && strings.Contains(txt, " key in "))
	if !isConflict {
		return KnownHostConflict{}, false
	}

	c := KnownHostConflict{
		Target:        formatKnownHostTarget(fallbackHost, fallbackPort),
		KnownHostFile: defaultFile,
	}

	lines := strings.Split(txt, "\n")
	expectFP := false
	for _, raw := range lines {
		line := strings.TrimSpace(strings.TrimSuffix(raw, "\r"))
		if line == "" {
			continue
		}
		if expectFP {
			expectFP = false
			fp := strings.TrimSuffix(line, ".")
			if strings.HasPrefix(fp, "SHA256:") || strings.HasPrefix(fp, "MD5:") {
				c.RemoteFingerprint = fp
			}
			continue
		}
		if strings.HasPrefix(line, "The fingerprint for the ") && strings.HasSuffix(line, " key sent by the remote host is") {
			expectFP = true
			continue
		}
		if strings.HasPrefix(line, "Offending ") {
			if idx := strings.Index(line, " key in "); idx > len("Offending ") {
				c.KeyType = strings.TrimSpace(line[len("Offending "):idx])
				loc := strings.TrimSpace(line[idx+len(" key in "):])
				if colon := strings.LastIndex(loc, ":"); colon > 0 {
					c.KnownHostFile = strings.TrimSpace(loc[:colon])
					if n, err := strconv.Atoi(strings.TrimSpace(loc[colon+1:])); err == nil && n > 0 {
						c.Line = n
					}
				} else if loc != "" {
					c.KnownHostFile = loc
				}
			}
			continue
		}
		if strings.HasPrefix(line, "Host key for ") {
			if end := strings.Index(line, " has changed"); end > len("Host key for ") {
				t := strings.TrimSpace(line[len("Host key for "):end])
				if t != "" {
					c.Target = t
				}
			}
			continue
		}
		if strings.HasPrefix(line, "ssh-keygen ") && strings.Contains(line, " -R ") {
			if f, rTarget, ok := parseSSHKeygenRemoveLine(line); ok {
				if f != "" {
					c.KnownHostFile = f
				}
				if rTarget != "" {
					c.Target = rTarget
				}
			}
		}
	}

	c.Host, c.Port = splitKnownHostTarget(c.Target, fallbackPort)
	return c, true
}

func parseSSHKeygenRemoveLine(line string) (file, target string, ok bool) {
	tokens := splitShellWords(line)
	for i := 0; i < len(tokens)-1; i++ {
		switch tokens[i] {
		case "-f":
			file = tokens[i+1]
		case "-R":
			target = tokens[i+1]
		}
	}
	return file, target, file != "" || target != ""
}

func splitShellWords(s string) []string {
	var words []string
	var cur strings.Builder
	var quote rune
	for _, r := range s {
		switch {
		case quote != 0:
			if r == quote {
				quote = 0
			} else {
				cur.WriteRune(r)
			}
		case r == '"' || r == '\'':
			quote = r
		case r == ' ' || r == '\t':
			if cur.Len() > 0 {
				words = append(words, cur.String())
				cur.Reset()
			}
		default:
			cur.WriteRune(r)
		}
	}
	if cur.Len() > 0 {
		words = append(words, cur.String())
	}
	return words
}

func formatConflictDetail(c KnownHostConflict) string {
	parts := []string{"主机指纹与本地记录不一致"}
	if c.KeyType != "" {
		parts[0] = fmt.Sprintf("%s 指纹与本地记录不一致", c.KeyType)
	}
	if c.DisplayFile != "" && c.Line > 0 {
		parts = append(parts, fmt.Sprintf("位于 %s:%d", c.DisplayFile, c.Line))
	} else if c.DisplayFile != "" {
		parts = append(parts, fmt.Sprintf("位于 %s", c.DisplayFile))
	}
	if c.RemoteFingerprint != "" {
		parts = append(parts, fmt.Sprintf("远端指纹 %s", c.RemoteFingerprint))
	}
	return strings.Join(parts, " · ")
}

func isUnreachableSSHOutput(txt string) bool {
	markers := []string{
		"Connection timed out",
		"Operation timed out",
		"Connection refused",
		"No route to host",
		"Could not resolve hostname",
		"Network is unreachable",
		"Connection closed by",
		"kex_exchange_identification",
		"Connection reset by peer",
	}
	for _, m := range markers {
		if strings.Contains(txt, m) {
			return true
		}
	}
	return false
}
