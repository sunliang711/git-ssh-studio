package gitcfg

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"git-ssh-studio/internal/paths"
)

// Reader inspects Git configuration files and runtime state without mutating disk.
type Reader struct {
	Paths *paths.Paths
}

// Overview gathers global Git settings, includeIf rules, signing readiness, and credential helpers.
func (r *Reader) Overview() (*Overview, error) {
	globalVals := r.readGitFileAll(r.Paths.GitConfig)
	// Identity and signing may live entirely in an included file, for example an applied Git profile.
	for key, values := range r.readIncludedValues() {
		if len(globalVals[key]) == 0 {
			globalVals[key] = values
		}
	}

	ov := &Overview{
		GlobalUser: UserIdentity{
			Name:       firstVal(globalVals["user.name"]),
			Email:      firstVal(globalVals["user.email"]),
			SigningKey: firstVal(globalVals["user.signingkey"]),
		},
		CoreSettings: CoreSettings{
			Editor:       firstVal(globalVals["core.editor"]),
			PullRebase:   firstVal(globalVals["pull.rebase"]),
			PushDefault:  firstVal(globalVals["push.default"]),
			ExcludesFile: firstVal(globalVals["core.excludesfile"]),
		},
	}

	allowedFile := r.effectiveGlobalValue("gpg.ssh.allowedSignersFile")
	if allowedFile == "" {
		allowedFile = firstVal(globalVals["gpg.ssh.allowedSignersFile"])
	}
	if allowedFile == "" {
		allowedFile = firstVal(globalVals["gpg.ssh.allowedsignersfile"])
	}
	if allowedFile == "" {
		allowedFile = r.Paths.GitAllowedSigners
	} else {
		allowedFile = r.Paths.ExpandHome(allowedFile)
	}

	sshProgram := firstVal(globalVals["gpg.ssh.program"])
	gpgProgram := firstVal(globalVals["gpg.program"])
	commitSign := strings.EqualFold(firstVal(globalVals["commit.gpgsign"]), "true")
	tagSign := strings.EqualFold(firstVal(globalVals["tag.gpgsign"]), "true")
	gpgFormat := firstVal(globalVals["gpg.format"])
	signingKey := ov.GlobalUser.SigningKey

	ov.Signing = SigningStatus{
		CommitGpgSign:        commitSign,
		TagGpgSign:           tagSign,
		GpgFormat:            gpgFormat,
		SSHProgram:           sshProgram,
		GPGProgram:           gpgProgram,
		SigningKey:           signingKey,
		AllowedSignersFile:   allowedFile,
		OnePasswordBinReady:  fileExists(r.Paths.OnePasswordSignBin),
		OnePasswordSockReady: socketExists(r.Paths.OnePasswordSock),
		LocalKeyReady:        r.isLocalSigningKeyReady(signingKey),
		CommentedOnePassKey:  r.findCommentedOnePassKey(),
	}
	ov.Signing.Mode = classifySigningMode(ov.Signing)

	ov.GlobalConfig = r.ReadConfigFile(r.Paths.GitConfig)
	ov.IncludeRules = r.readIncludeRules()
	ov.IncludeIfRules = r.readIncludeIfRules(ov.IncludeRules)
	ov.AllowedSigners = r.readAllowedSigners(allowedFile)
	ov.CredentialHelpers = r.readCredentialHelpers()
	ov.LocalPubKeys = r.readLocalPubKeys()
	ov.OnePasswordKeys = r.readOnePasswordKeys()

	return ov, nil
}

// Simulate resolves effective Git identity and signing settings for a local repo path or remote URL.
func (r *Reader) Simulate(input string) (*SimulateResult, error) {
	input = strings.TrimSpace(input)
	if input == "" {
		return nil, errors.New("input path or remote URL is required")
	}

	expanded := r.Paths.ExpandHome(input)
	if info, err := os.Stat(expanded); err == nil && info.IsDir() {
		res, err := r.simulateDir(expanded, input, "repo")
		if err != nil {
			return nil, err
		}
		res.InRepo = r.gitCmd(expanded, "rev-parse", "--git-dir").Run() == nil
		return res, nil
	}
	if filepath.IsAbs(expanded) {
		return nil, fmt.Errorf("目录不存在: %s", input)
	}

	// Treat as remote URL: run git config inside a temporary repo with origin pointing to input.
	tmpDir, err := os.MkdirTemp("", "gsctl-git-sim-*")
	if err != nil {
		return nil, err
	}
	defer func() { _ = os.RemoveAll(tmpDir) }()

	if out, err := r.gitCmd(tmpDir, "init", "-q").CombinedOutput(); err != nil {
		return nil, errors.New(strings.TrimSpace(string(out)))
	}
	if out, err := r.gitCmd(tmpDir, "remote", "add", "origin", input).CombinedOutput(); err != nil {
		return nil, errors.New(strings.TrimSpace(string(out)))
	}
	res, err := r.simulateDir(tmpDir, input, "remote_url")
	if err != nil {
		return nil, err
	}
	res.InRepo = true
	res.RemoteURL = input
	return res, nil
}

func (r *Reader) simulateDir(dir, rawInput, mode string) (*SimulateResult, error) {
	out, err := r.gitCmd(dir, "config", "--list", "--show-origin", "--includes").Output()
	if err != nil {
		return nil, err
	}
	res := &SimulateResult{
		Input:   rawInput,
		Mode:    mode,
		Sources: make(map[string]string),
	}
	scanner := bufio.NewScanner(strings.NewReader(string(out)))
	for scanner.Scan() {
		line := scanner.Text()
		origin, kv, ok := strings.Cut(line, "\t")
		if !ok {
			continue
		}
		key, val, ok := strings.Cut(kv, "=")
		if !ok {
			continue
		}
		origin = strings.TrimPrefix(origin, "file:")
		switch key {
		case "user.name":
			res.Effective.Name = val
			res.Sources["user.name"] = origin
		case "user.email":
			res.Effective.Email = val
			res.Sources["user.email"] = origin
		case "user.signingkey":
			res.Effective.SigningKey = val
			res.Sources["user.signingkey"] = origin
		case "commit.gpgsign":
			res.CommitSign = strings.EqualFold(val, "true")
			res.Sources["commit.gpgsign"] = origin
		case "gpg.ssh.program":
			res.SSHProgram = val
			res.Sources["gpg.ssh.program"] = origin
		case "remote.origin.url":
			if res.RemoteURL == "" {
				res.RemoteURL = val
			}
		}
	}
	return res, nil
}

// InspectConfigFile safely validates and reads any Git config file (even before it is included).
func (r *Reader) InspectConfigFile(rawPath string) (ConfigFileSnapshot, error) {
	rawPath = strings.TrimSpace(rawPath)
	if rawPath == "" {
		return ConfigFileSnapshot{}, errors.New("配置文件路径不能为空")
	}
	clean := r.resolveConfigPath(rawPath)
	if r.Paths.IsSensitivePath(clean) {
		return ConfigFileSnapshot{}, fmt.Errorf("禁止读取敏感路径: %s", r.Paths.CollapseHome(clean))
	}
	relSSH, err := filepath.Rel(r.Paths.SSHDir, clean)
	if err == nil && relSSH != ".." && !strings.HasPrefix(relSSH, ".."+string(filepath.Separator)) {
		return ConfigFileSnapshot{}, fmt.Errorf("不允许通过 Git 配置器读取 ~/.ssh 内文件: %s", r.Paths.CollapseHome(clean))
	}
	if isSystemProtectedPath(clean) {
		return ConfigFileSnapshot{}, fmt.Errorf("禁止读取系统目录下的文件: %s", clean)
	}
	if info, statErr := os.Stat(clean); statErr == nil && info.IsDir() {
		return ConfigFileSnapshot{}, fmt.Errorf("目标路径是目录，请选择具体文件: %s", r.Paths.CollapseHome(clean))
	}
	if fileExists(clean) {
		if out, err := r.gitCmd("", "config", "--file", clean, "--list").CombinedOutput(); err != nil {
			return ConfigFileSnapshot{}, fmt.Errorf("文件不是有效的 Git 配置: %s", strings.TrimSpace(string(out)))
		}
	}
	return r.ReadConfigFile(clean), nil
}

// ReadConfigFile parses all active key-value entries of a single Git config file via `git config --list --null`.
func (r *Reader) ReadConfigFile(path string) ConfigFileSnapshot {
	clean := filepath.Clean(r.Paths.ExpandHome(path))
	snap := ConfigFileSnapshot{
		Path:        clean,
		DisplayPath: r.Paths.CollapseHome(clean),
		Exists:      fileExists(clean),
		Entries:     []ConfigEntry{},
	}
	if !snap.Exists {
		return snap
	}
	out, err := r.gitCmd("", "config", "--file", clean, "--list", "--null").Output()
	if err != nil {
		return snap
	}
	for _, rec := range strings.Split(string(out), "\x00") {
		if rec == "" {
			continue
		}
		fullKey, val, hasVal := strings.Cut(rec, "\n")
		if !hasVal {
			val = "true"
		}
		firstDot := strings.IndexByte(fullKey, '.')
		lastDot := strings.LastIndexByte(fullKey, '.')
		if firstDot <= 0 || lastDot >= len(fullKey)-1 {
			continue
		}
		entry := ConfigEntry{
			Section: fullKey[:firstDot],
			Key:     fullKey[lastDot+1:],
			Value:   val,
		}
		if lastDot > firstDot {
			entry.Subsection = fullKey[firstDot+1 : lastDot]
		}
		snap.Entries = append(snap.Entries, entry)
	}
	return snap
}

func (r *Reader) effectiveGlobalValue(key string) string {
	out, err := r.gitCmd("", "config", "--file", r.Paths.GitConfig, "--includes", "--get", key).Output()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(out))
}

func (r *Reader) readIncludeRules() []IncludeRule {
	raw, err := os.ReadFile(r.Paths.GitConfig)
	if err != nil {
		return []IncludeRule{}
	}
	rules := []IncludeRule{}
	inInclude := false
	seenMainSection := false
	scanner := bufio.NewScanner(strings.NewReader(string(raw)))
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") || strings.HasPrefix(line, ";") {
			continue
		}
		if strings.HasPrefix(line, "[") && strings.HasSuffix(line, "]") {
			inner := strings.TrimSpace(line[1 : len(line)-1])
			lower := strings.ToLower(inner)
			if strings.EqualFold(inner, "include") {
				inInclude = true
			} else {
				inInclude = false
				if !strings.HasPrefix(lower, "includeif ") {
					seenMainSection = true
				}
			}
			continue
		}
		if !inInclude {
			continue
		}
		k, v, ok := strings.Cut(line, "=")
		if !ok || !strings.EqualFold(strings.TrimSpace(k), "path") {
			continue
		}
		rawPath := strings.Trim(strings.TrimSpace(v), `"`)
		if rawPath == "" {
			continue
		}
		resolved := r.resolveConfigPath(rawPath)
		rules = append(rules, IncludeRule{
			RawPath:   rawPath,
			Path:      resolved,
			Exists:    fileExists(resolved),
			AfterMain: seenMainSection,
			Config:    r.ReadConfigFile(resolved),
		})
	}
	return rules
}

func (r *Reader) resolveConfigPath(rawPath string) string {
	return r.resolveConfigPathFrom(r.Paths.GitConfig, rawPath)
}

func (r *Reader) resolveConfigPathFrom(baseFile, rawPath string) string {
	resolved := r.Paths.ExpandHome(rawPath)
	if !filepath.IsAbs(resolved) {
		resolved = filepath.Join(filepath.Dir(baseFile), resolved)
	}
	return filepath.Clean(resolved)
}

func (r *Reader) readGitFileAll(path string) map[string][]string {
	if !fileExists(path) {
		return make(map[string][]string)
	}
	out, err := r.gitCmd("", "config", "--file", path, "--list").Output()
	if err != nil {
		return make(map[string][]string)
	}
	return parseKeyValues(string(out))
}

// readIncludedValues lists ~/.gitconfig with plain includes followed. It runs from the root folder so
// that per-directory conditions of the current repository do not leak into the global view.
func (r *Reader) readIncludedValues() map[string][]string {
	if !fileExists(r.Paths.GitConfig) {
		return nil
	}
	out, err := r.gitCmd("/", "config", "--file", r.Paths.GitConfig, "--includes", "--list").Output()
	if err != nil {
		return nil
	}
	return parseKeyValues(string(out))
}

func parseKeyValues(out string) map[string][]string {
	result := make(map[string][]string)
	scanner := bufio.NewScanner(strings.NewReader(out))
	for scanner.Scan() {
		k, v, ok := strings.Cut(scanner.Text(), "=")
		if !ok {
			continue
		}
		result[k] = append(result[k], v)
	}
	return result
}

func (r *Reader) readIncludeIfRules(includes []IncludeRule) []IncludeIfRule {
	sources := make([]string, 0, 1+len(includes))
	seen := make(map[string]bool)
	addSource := func(p string) {
		clean := filepath.Clean(p)
		if !seen[clean] {
			seen[clean] = true
			sources = append(sources, clean)
		}
	}
	addSource(r.Paths.GitConfig)
	for _, inc := range includes {
		if inc.Exists {
			addSource(inc.Path)
		}
	}

	rules := []IncludeIfRule{}
	for _, src := range sources {
		raw, err := os.ReadFile(src)
		if err != nil {
			continue
		}
		var currentCond string
		scanner := bufio.NewScanner(strings.NewReader(string(raw)))
		for scanner.Scan() {
			line := strings.TrimSpace(scanner.Text())
			if line == "" || strings.HasPrefix(line, "#") || strings.HasPrefix(line, ";") {
				continue
			}
			if strings.HasPrefix(line, "[") && strings.HasSuffix(line, "]") {
				currentCond = ""
				inner := strings.TrimSpace(line[1 : len(line)-1])
				lower := strings.ToLower(inner)
				if strings.HasPrefix(lower, "includeif ") {
					cond := strings.TrimSpace(inner[len("includeif "):])
					cond = strings.Trim(cond, `"`)
					currentCond = cond
				}
				continue
			}
			if currentCond == "" {
				continue
			}
			k, v, ok := strings.Cut(line, "=")
			if !ok {
				continue
			}
			if strings.EqualFold(strings.TrimSpace(k), "path") {
				rawPath := strings.TrimSpace(v)
				rawPath = strings.Trim(rawPath, `"`)
				resolved := r.resolveConfigPathFrom(src, rawPath)
				vals := r.readGitFileAll(resolved)
				rules = append(rules, IncludeIfRule{
					Condition:  currentCond,
					RawPath:    rawPath,
					Path:       resolved,
					SourceFile: src,
					Exists:     fileExists(resolved),
					Identity: UserIdentity{
						Name:       firstVal(vals["user.name"]),
						Email:      firstVal(vals["user.email"]),
						SigningKey: firstVal(vals["user.signingkey"]),
					},
					Config: r.ReadConfigFile(resolved),
				})
			}
		}
	}
	return rules
}

func (r *Reader) readAllowedSigners(path string) []AllowedSigner {
	raw, err := os.ReadFile(path)
	if err != nil {
		return []AllowedSigner{}
	}
	list := []AllowedSigner{}
	scanner := bufio.NewScanner(strings.NewReader(string(raw)))
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 3 {
			continue
		}
		var comment string
		if len(fields) > 3 {
			comment = strings.Join(fields[3:], " ")
		}
		list = append(list, AllowedSigner{
			Principal: fields[0],
			KeyType:   fields[1],
			PublicKey: fields[2],
			Comment:   comment,
		})
	}
	return list
}

func (r *Reader) readCredentialHelpers() []CredentialHelper {
	out, err := r.gitCmd("", "config", "--list", "--show-origin", "--show-scope", "--includes").Output()
	if err != nil {
		return []CredentialHelper{}
	}
	helpers := []CredentialHelper{}
	scanner := bufio.NewScanner(strings.NewReader(string(out)))
	for scanner.Scan() {
		parts := strings.SplitN(scanner.Text(), "\t", 3)
		if len(parts) != 3 {
			continue
		}
		scope, origin, kv := parts[0], strings.TrimPrefix(parts[1], "file:"), parts[2]
		k, v, ok := strings.Cut(kv, "=")
		if !ok || !strings.EqualFold(k, "credential.helper") {
			continue
		}
		helpers = append(helpers, CredentialHelper{
			Scope:  scope,
			Origin: origin,
			Helper: v,
		})
	}
	return helpers
}

func (r *Reader) readLocalPubKeys() []PubKeyCandidate {
	matches, err := filepath.Glob(filepath.Join(r.Paths.SSHDir, "*.pub"))
	if err != nil {
		return []PubKeyCandidate{}
	}
	res := []PubKeyCandidate{}
	for _, p := range matches {
		raw, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		line := strings.TrimSpace(string(raw))
		if line == "" {
			continue
		}
		fields := strings.Fields(line)
		comment := ""
		if len(fields) >= 3 {
			comment = strings.Join(fields[2:], " ")
		}
		res = append(res, PubKeyCandidate{
			Source:        "local",
			Value:         r.Paths.CollapseHome(p),
			Comment:       comment + " (" + line + ")",
			FilePath:      p,
			PublicKeyLine: line,
		})
	}
	return res
}

func (r *Reader) readOnePasswordKeys() []PubKeyCandidate {
	candidates := []PubKeyCandidate{}
	seen := make(map[string]bool)

	if socketExists(r.Paths.OnePasswordSock) {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		cmd := exec.CommandContext(ctx, "ssh-add", "-L")
		cmd.Env = append(os.Environ(), "SSH_AUTH_SOCK="+r.Paths.OnePasswordSock)
		if out, err := cmd.Output(); err == nil {
			scanner := bufio.NewScanner(strings.NewReader(string(out)))
			for scanner.Scan() {
				line := strings.TrimSpace(scanner.Text())
				if line == "" || strings.HasPrefix(line, "The agent has no") {
					continue
				}
				fields := strings.Fields(line)
				if len(fields) < 2 {
					continue
				}
				keyVal := fields[0] + " " + fields[1]
				comment := ""
				if len(fields) >= 3 {
					comment = strings.Join(fields[2:], " ")
				}
				seen[keyVal] = true
				candidates = append(candidates, PubKeyCandidate{
					Source:        "1password-agent",
					Value:         keyVal,
					Comment:       comment,
					PublicKeyLine: line,
				})
			}
		}
	}

	if ck := r.findCommentedOnePassKey(); ck != "" {
		fields := strings.Fields(ck)
		keyVal := ck
		if len(fields) >= 2 {
			keyVal = fields[0] + " " + fields[1]
		}
		if !seen[keyVal] {
			candidates = append(candidates, PubKeyCandidate{
				Source:        "gitconfig-comment",
				Value:         ck,
				Comment:       "来自 ~/.gitconfig 注释中的 1Password 公钥",
				PublicKeyLine: ck,
			})
		}
	}
	return candidates
}

func (r *Reader) findCommentedOnePassKey() string {
	raw, err := os.ReadFile(r.Paths.GitConfig)
	if err != nil {
		return ""
	}
	scanner := bufio.NewScanner(strings.NewReader(string(raw)))
	for scanner.Scan() {
		trimmed := strings.TrimSpace(scanner.Text())
		if !strings.HasPrefix(trimmed, "#") && !strings.HasPrefix(trimmed, ";") {
			continue
		}
		uncommented := strings.TrimSpace(strings.TrimLeft(trimmed, "#;"))
		if strings.HasPrefix(strings.ToLower(uncommented), "signingkey") {
			_, val, ok := strings.Cut(uncommented, "=")
			if ok {
				val = strings.TrimSpace(val)
				if strings.HasPrefix(val, "ssh-") {
					return val
				}
			}
		}
	}
	return ""
}

func (r *Reader) isLocalSigningKeyReady(signingKey string) bool {
	if signingKey == "" {
		return fileExists(r.Paths.DefaultLocalSSHKeyPub)
	}
	if strings.HasPrefix(signingKey, "ssh-") {
		return fileExists(r.Paths.DefaultLocalSSHKeyPub)
	}
	expanded := r.Paths.ExpandHome(signingKey)
	if fileExists(expanded) {
		return true
	}
	return fileExists(expanded + ".pub")
}

func (r *Reader) gitCmd(dir string, args ...string) *exec.Cmd {
	var fullArgs []string
	if dir != "" {
		fullArgs = append(fullArgs, "-C", dir)
	}
	fullArgs = append(fullArgs, args...)
	cmd := exec.Command("git", fullArgs...)
	env := filteredEnv(os.Environ(), "HOME", "GIT_CONFIG_GLOBAL")
	env = append(env, "HOME="+r.Paths.HomeDir, "GIT_CONFIG_GLOBAL="+r.Paths.GitConfig)
	cmd.Env = env
	return cmd
}

func filteredEnv(env []string, dropKeys ...string) []string {
	out := make([]string, 0, len(env))
	for _, kv := range env {
		drop := false
		for _, k := range dropKeys {
			if strings.HasPrefix(kv, k+"=") {
				drop = true
				break
			}
		}
		if !drop {
			out = append(out, kv)
		}
	}
	return out
}

func classifySigningMode(s SigningStatus) string {
	if !s.CommitGpgSign {
		return "disabled"
	}
	if strings.Contains(s.SSHProgram, "op-ssh-sign") || (strings.EqualFold(s.GpgFormat, "ssh") && strings.HasPrefix(s.SigningKey, "ssh-")) {
		return "1password"
	}
	if strings.EqualFold(s.GpgFormat, "ssh") {
		return "local"
	}
	if s.GpgFormat == "" || strings.EqualFold(s.GpgFormat, "openpgp") {
		return "gpg"
	}
	return "custom"
}

func firstVal(vals []string) string {
	if len(vals) == 0 {
		return ""
	}
	return vals[len(vals)-1]
}

func fileExists(p string) bool {
	if p == "" {
		return false
	}
	info, err := os.Stat(p)
	return err == nil && !info.IsDir()
}

func socketExists(p string) bool {
	if p == "" {
		return false
	}
	info, err := os.Stat(p)
	return err == nil && (info.Mode()&os.ModeSocket != 0)
}
