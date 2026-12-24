package sshcfg

import (
	"bufio"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"git-ssh-studio/internal/paths"
)

// Reader inspects layered SSH config files, Host entries, orphan files, and effective resolution.
type Reader struct {
	Paths *paths.Paths
}

// Overview gathers all SSH Include layers, hosts, orphan files, and agent status.
func (r *Reader) Overview() (*Overview, error) {
	includes := r.Paths.ReadSSHIncludes()
	ov := &Overview{
		WrapperPath:      r.Paths.SSHConfig,
		DefaultLocalFile: r.Paths.DefaultLocalSSHConfig,
		Includes:         includes,
		Hosts:            []HostEntry{},
		OrphanFiles:      []OrphanFile{},
		PublicKeys:       []string{},
	}

	seenAlias := make(map[string]string) // alias -> first file DisplayPath
	visited := make(map[string]bool)

	for _, inc := range includes {
		r.collectFromFile(inc.Path, inc.Layer, inc.Tracked, visited, seenAlias, &ov.Hosts)
	}

	writable := writableFiles(r.Paths, includes)
	for i := range ov.Hosts {
		ov.Hosts[i].ReadOnly = !slices.Contains(writable, ov.Hosts[i].File)
	}

	// Detect orphan files that are present on disk but not in the Include chain.
	if !visited[r.Paths.LegacySSHLocal] {
		if raw, err := os.ReadFile(r.Paths.LegacySSHLocal); err == nil {
			ov.OrphanFiles = append(ov.OrphanFiles, OrphanFile{
				Path:        r.Paths.LegacySSHLocal,
				DisplayPath: r.Paths.CollapseHome(r.Paths.LegacySSHLocal),
				Kind:        "legacy_local",
				Summary:     "存在 ~/.ssh/local，但 ~/.ssh/config 引入的是 ~/.ssh/config.local，因此该文件当前未生效",
				Preview:     strings.TrimSpace(string(raw)),
			})
		}
	}
	if !visited[r.Paths.OrbStackSSHConfig] {
		if raw, err := os.ReadFile(r.Paths.OrbStackSSHConfig); err == nil {
			ov.OrphanFiles = append(ov.OrphanFiles, OrphanFile{
				Path:        r.Paths.OrbStackSSHConfig,
				DisplayPath: r.Paths.CollapseHome(r.Paths.OrbStackSSHConfig),
				Kind:        "orbstack",
				Summary:     "检测到 OrbStack SSH 配置，尚未在本地层中 Include 引入",
				Preview:     firstLines(string(raw), 10),
			})
		}
	}

	// Agent status.
	sockUp := isSocket(r.Paths.OnePasswordSock)
	activeAgent := false
	for _, h := range ov.Hosts {
		if strings.Contains(h.IdentityAgent, "1password") {
			activeAgent = true
			break
		}
	}
	ov.OnePasswordAgent = AgentStatus{
		OnePasswordSock: r.Paths.OnePasswordSock,
		OnePasswordUp:   sockUp,
		ActiveInConfig:  activeAgent,
		SSHAuthSock:     os.Getenv("SSH_AUTH_SOCK"),
	}

	// Public keys in ~/.ssh/*.pub
	if pubs, err := filepath.Glob(filepath.Join(r.Paths.SSHDir, "*.pub")); err == nil {
		for _, p := range pubs {
			ov.PublicKeys = append(ov.PublicKeys, r.Paths.CollapseHome(p))
		}
	}

	return ov, nil
}

func (r *Reader) collectFromFile(filePath, layer string, tracked bool, visited map[string]bool, seenAlias map[string]string, hosts *[]HostEntry) {
	clean := filepath.Clean(filePath)
	if visited[clean] {
		return
	}
	visited[clean] = true

	raw, err := os.ReadFile(clean)
	if err != nil {
		return
	}
	doc := parseSSHConfig(string(raw))
	display := r.Paths.CollapseHome(clean)

	// Walk nested Include directives in preamble as local files.
	for _, line := range doc.preamble {
		trimmed := strings.TrimSpace(line)
		fields := strings.Fields(trimmed)
		if len(fields) >= 2 && strings.EqualFold(fields[0], "Include") {
			for _, incRaw := range fields[1:] {
				expanded := r.Paths.ExpandHome(incRaw)
				if !filepath.IsAbs(expanded) {
					expanded = filepath.Join(r.Paths.SSHDir, expanded)
				}
				r.collectFromFile(expanded, layer, false, visited, seenAlias, hosts)
			}
		}
	}

	for i, b := range doc.blocks {
		primary := ""
		if len(b.aliases) > 0 {
			primary = b.aliases[0]
		}
		entry := HostEntry{
			Kind:         b.kind,
			Header:       b.headerLine,
			Aliases:      append([]string{}, b.aliases...),
			PrimaryAlias: primary,
			File:         clean,
			DisplayFile:  display,
			Layer:        layer,
			Tracked:      tracked,
			Group:        b.group,
			Options:      append([]HostOption{}, b.options...),
			Index:        i,
			Note:         commentText(b.leadingComments),
		}
		// OpenSSH uses the first value of a repeated option.
		setFirst := func(dst *string, value string) {
			if *dst == "" {
				*dst = value
			}
		}
		for _, opt := range b.options {
			switch strings.ToLower(opt.Key) {
			case "hostname":
				setFirst(&entry.HostName, opt.Value)
			case "user":
				setFirst(&entry.User, opt.Value)
			case "port":
				setFirst(&entry.Port, opt.Value)
			case "forwardagent":
				setFirst(&entry.ForwardAgent, opt.Value)
			case "identityfile":
				setFirst(&entry.IdentityFile, opt.Value)
			case "identityagent":
				setFirst(&entry.IdentityAgent, opt.Value)
			case "proxyjump":
				setFirst(&entry.ProxyJump, opt.Value)
			}
		}
		if b.kind == "host" && primary != "" && primary != "*" && !strings.ContainsAny(primary, "*?") {
			if prev, exists := seenAlias[primary]; exists {
				entry.OverriddenBy = prev
			} else {
				seenAlias[primary] = display
			}
		}
		*hosts = append(*hosts, entry)
	}
}

// commentText returns the comments describing a host itself, without the group banner.
func commentText(comments []string) string {
	_, own := splitBanner(comments)
	var lines []string
	for _, c := range own {
		if text := strings.TrimSpace(strings.TrimLeft(strings.TrimSpace(c), "#")); text != "" {
			lines = append(lines, text)
		}
	}
	return strings.Join(lines, "\n")
}

// ResolveHost runs `ssh -F <wrapper> -G <alias>` to compute exact OpenSSH resolution.
func (r *Reader) ResolveHost(alias string) (*ResolveResult, error) {
	alias = strings.TrimSpace(alias)
	if alias == "" || strings.HasPrefix(alias, "-") || strings.ContainsAny(alias, " \t\n\r") {
		return nil, fmt.Errorf("无效的主机别名: %q", alias)
	}
	cmd := sshCmdWithConfig(r.Paths.HomeDir, r.Paths.SSHConfig, "-G", alias)
	out, err := cmd.CombinedOutput()
	if err != nil {
		return nil, fmt.Errorf("ssh -G 执行失败: %s", strings.TrimSpace(string(out)))
	}

	res := &ResolveResult{
		Alias:     alias,
		Effective: make(map[string]string),
	}
	scanner := bufio.NewScanner(strings.NewReader(string(out)))
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		k, v, ok := strings.Cut(line, " ")
		if !ok {
			continue
		}
		k = strings.ToLower(strings.TrimSpace(k))
		v = strings.TrimSpace(v)
		if k == "identityfile" {
			res.IdentityFile = append(res.IdentityFile, v)
		}
		if _, exists := res.Effective[k]; !exists {
			res.Effective[k] = v
		}
		switch k {
		case "hostname":
			res.HostName = v
		case "user":
			res.User = v
		case "port":
			res.Port = v
		case "identityagent":
			res.IdentityAgent = v
		case "forwardagent":
			res.ForwardAgent = v
		case "proxyjump":
			res.ProxyJump = v
		case "serveraliveinterval":
			res.ServerAliveInterval = v
		}
	}
	return res, nil
}

func isSocket(p string) bool {
	if p == "" {
		return false
	}
	info, err := os.Stat(p)
	return err == nil && (info.Mode()&os.ModeSocket != 0)
}

func firstLines(s string, maxLines int) string {
	lines := strings.Split(strings.TrimSpace(s), "\n")
	if len(lines) <= maxLines {
		return strings.Join(lines, "\n")
	}
	return strings.Join(lines[:maxLines], "\n") + "\n..."
}
