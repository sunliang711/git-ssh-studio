package gitprofile

import (
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"ops-studio/internal/remote"
)

// requirement is something a profile needs on the target to work as intended. It can be checked against
// a snapshot, or by the install script of an exported profile.
type requirement struct {
	message string
	met     func(snap *snapshot) bool
	// shell is the same check as a shell condition.
	shell string
}

var homePathRegex = regexp.MustCompile(`(?:^|[\s"'=:!])(/(?:Users|home)/[^/\s"']+)`)

func requirements(b *bundle) []requirement {
	var out []requirement
	need := func(r requirement, format string, args ...any) {
		r.message = fmt.Sprintf(format, args...)
		if !slices.ContainsFunc(out, func(o requirement) bool { return o.message == r.message }) {
			out = append(out, r)
		}
	}
	all := slices.Concat(b.Entries, b.Identity)
	for _, e := range all {
		id := entryID(e)
		if probe := b.probeFor(e); probe != "" {
			if name, isCmd := strings.CutPrefix(probe, "cmd:"); isCmd {
				need(needProbe(probe), "%s 用到的命令 %s 在目标机器上找不到", id, name)
			} else {
				need(needProbe(probe), "%s 指向的 %s 在目标机器上不存在", id, probe)
			}
			continue
		}
		if strings.HasPrefix(id, "credential.") && strings.HasSuffix(id, ".helper") {
			switch {
			case strings.HasPrefix(e.Value, "osxkeychain"):
				need(needOS("Darwin"), "%s = osxkeychain 只能在 macOS 上使用", id)
			case strings.HasPrefix(e.Value, "libsecret"):
				need(needOS("Linux"), "%s = libsecret 只能在 Linux 上使用", id)
			}
		}
		for _, m := range homePathRegex.FindAllStringSubmatch(e.Value, -1) {
			need(needHome(m[1]), "%s 里写死了别的主目录 %s", id, m[1])
		}
	}
	if signsWithGPG(b) {
		need(needProbe("cmd:gpg"), "开启了提交签名，但目标机器没有 gpg，提交会失败")
	}
	for _, e := range all {
		switch {
		case strings.HasPrefix(e.Subsection, "hasconfig:"):
			need(needGit(2, 36), "目标机器的 git 太旧，不支持按仓库地址切换身份（需要 2.36）")
		case isSection(e.Section, "includeIf"):
			need(needGit(2, 13), "目标机器的 git 太旧，不支持按目录切换身份（需要 2.13）")
		case entryID(e) == "gpg.format" && e.Value == "ssh":
			need(needGit(2, 34), "目标机器的 git 太旧，不支持 SSH 签名（需要 2.34）")
		}
	}
	return out
}

func needProbe(probe string) requirement {
	return requirement{met: func(snap *snapshot) bool { return snap.Found[probe] }, shell: probeTest(probe)}
}

func needOS(name string) requirement {
	return requirement{met: func(snap *snapshot) bool { return snap.OS == name }, shell: `[ "$(uname -s)" = ` + name + " ]"}
}

func needHome(dir string) requirement {
	return requirement{met: func(snap *snapshot) bool { return snap.Home == dir }, shell: `[ "$HOME" = ` + remote.Quote(dir) + " ]"}
}

func needGit(wantMajor, wantMinor int) requirement {
	return requirement{
		met: func(snap *snapshot) bool {
			major, minor, ok := gitVersion(snap.GitVersion)
			return !ok || major > wantMajor || major == wantMajor && minor >= wantMinor
		},
		shell: fmt.Sprintf("git_at_least %d %d", wantMajor, wantMinor),
	}
}

func gitVersion(v string) (major, minor int, ok bool) {
	parts := strings.SplitN(v, ".", 3)
	if len(parts) < 2 {
		return 0, 0, false
	}
	major, errMajor := strconv.Atoi(parts[0])
	minor, errMinor := strconv.Atoi(parts[1])
	return major, minor, errMajor == nil && errMinor == nil
}

// portabilityWarnings reports settings that will not work on the target as they are.
func portabilityWarnings(b *bundle, snap *snapshot) []string {
	var out []string
	for _, name := range b.Missing {
		out = append(out, fmt.Sprintf("档案里缺少附属文件 %s，引用它的设置不会生效", name))
	}
	for _, r := range requirements(b) {
		if !r.met(snap) {
			out = append(out, r.message)
		}
	}
	return out
}
