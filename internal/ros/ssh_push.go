package ros

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"time"
)

var validSSHAlias = regexp.MustCompile(`^[A-Za-z0-9._@-]+$`)

// SSHPushRequest pushes a standalone RouterOS snippet to an existing router via SSH config alias.
type SSHPushRequest struct {
	Alias            string `json:"alias"`
	Script           string `json:"script"`
	Module           string `json:"module,omitempty"`
	BackupBeforePush *bool  `json:"backup_before_push,omitempty"`
	ValidateOnly     bool   `json:"validate_only,omitempty"`
}

// SSHPushResult reports the step-by-step outcome of a backup + :parse + /import push.
type SSHPushResult struct {
	OK         bool   `json:"ok"`
	Alias      string `json:"alias"`
	BackupName string `json:"backup_name,omitempty"`
	ParsedOK   bool   `json:"parsed_ok"`
	Executed   bool   `json:"executed"`
	Output     string `json:"output"`
	Error      string `json:"error,omitempty"`
}

// ValidateSSHAlias ensures the target SSH alias cannot inject CLI flags.
func ValidateSSHAlias(alias string) (string, error) {
	a := strings.TrimSpace(alias)
	if a == "" {
		return "", fmt.Errorf("请选择或填写目标 SSH 主机别名")
	}
	if strings.HasPrefix(a, "-") || !validSSHAlias.MatchString(a) {
		return "", fmt.Errorf("无效的 SSH 主机别名: %q", alias)
	}
	return a, nil
}

// PushSnippetViaSSH optionally backs up the target RouterOS, uploads the snippet via scp,
// validates syntax with :parse, optionally imports it, and removes the temporary remote file.
func PushSnippetViaSSH(ctx context.Context, req SSHPushRequest) (*SSHPushResult, error) {
	alias, err := ValidateSSHAlias(req.Alias)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(req.Script) == "" {
		return nil, fmt.Errorf("命令片段为空，请先生成命令片段")
	}

	backupBefore := BoolOr(req.BackupBeforePush, true) && !req.ValidateOnly
	stamp := time.Now().Format("20060102-150405")
	remoteFile := fmt.Sprintf("gsctl-push-%s.rsc", stamp)

	res := &SSHPushResult{Alias: alias}
	var logBuf strings.Builder

	ctx, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()

	// 1. Write snippet to a restrictive local temp file.
	tmpFile, err := os.CreateTemp("", "gsctl-ros-push-*.rsc")
	if err != nil {
		return nil, fmt.Errorf("创建本地临时文件失败: %w", err)
	}
	tmpPath := tmpFile.Name()
	defer func() { _ = os.Remove(tmpPath) }()
	if err := os.Chmod(tmpPath, 0o600); err != nil {
		_ = tmpFile.Close()
		return nil, err
	}
	if _, err := tmpFile.WriteString(req.Script); err != nil {
		_ = tmpFile.Close()
		return nil, err
	}
	if err := tmpFile.Close(); err != nil {
		return nil, err
	}

	runSSH := func(cmd string) (string, error) {
		c := exec.CommandContext(ctx, "ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", alias, cmd)
		out, runErr := c.CombinedOutput()
		return strings.TrimSpace(string(out)), runErr
	}

	// 2. Optional backup on the router before modifying anything.
	if backupBefore {
		backupName := fmt.Sprintf("gsctl-pre-%s", stamp)
		backupCmd := fmt.Sprintf(`/system backup save dont-encrypt=yes name="%s"; /export file="%s"`, backupName, backupName)
		out, bErr := runSSH(backupCmd)
		logBuf.WriteString("=== 1. 执行前备份 ===\n")
		if out != "" {
			logBuf.WriteString(out + "\n")
		}
		if bErr != nil {
			res.Error = fmt.Sprintf("执行前备份失败，已中止推送: %v", bErr)
			res.Output = logBuf.String()
			return res, nil
		}
		res.BackupName = backupName
		fmt.Fprintf(&logBuf, "已保存备份: %s.backup / %s.rsc\n\n", backupName, backupName)
	}

	// 3. Upload snippet via scp.
	scpCmd := exec.CommandContext(ctx, "scp", "-O", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", tmpPath, alias+":"+remoteFile)
	scpOut, scpErr := scpCmd.CombinedOutput()
	if scpErr != nil {
		// Retry without -O in case target prefers SFTP subsystem (RouterOS 7 supports both).
		scpCmd2 := exec.CommandContext(ctx, "scp", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", tmpPath, alias+":"+remoteFile)
		scpOut2, scpErr2 := scpCmd2.CombinedOutput()
		if scpErr2 != nil {
			res.Error = fmt.Sprintf("上传临时脚本失败: %s / %s", strings.TrimSpace(string(scpOut)), strings.TrimSpace(string(scpOut2)))
			res.Output = logBuf.String()
			return res, nil
		}
		scpOut = scpOut2
	}
	defer func() {
		cleanCtx, cleanCancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cleanCancel()
		c := exec.CommandContext(cleanCtx, "ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", alias, fmt.Sprintf(`/file remove [find name="%s"]`, remoteFile))
		_ = c.Run()
	}()
	logBuf.WriteString("=== 上传临时脚本 ===\n")
	if s := strings.TrimSpace(string(scpOut)); s != "" {
		logBuf.WriteString(s + "\n")
	}
	fmt.Fprintf(&logBuf, "已上传: %s\n\n", remoteFile)

	// 4. Validate syntax with RouterOS :parse before executing anything.
	parseCmd := fmt.Sprintf(`:put [:typeof [:parse [/file get [find name="%s"] contents]]]`, remoteFile)
	parseOut, parseErr := runSSH(parseCmd)
	logBuf.WriteString("=== RouterOS :parse 语法校验 ===\n")
	if parseOut != "" {
		logBuf.WriteString(parseOut + "\n")
	}
	if parseErr != nil || !strings.Contains(strings.ToLower(parseOut), "code") {
		res.Error = fmt.Sprintf("RouterOS 语法校验未通过，未执行导入（输出: %s）", parseOut)
		res.Output = logBuf.String()
		return res, nil
	}
	res.ParsedOK = true
	logBuf.WriteString("语法校验通过 (code)\n\n")

	if req.ValidateOnly {
		res.OK = true
		res.Output = logBuf.String()
		return res, nil
	}

	// 5. Execute /import on the remote router.
	importOut, importErr := runSSH(fmt.Sprintf(`/import file-name="%s"`, remoteFile))
	logBuf.WriteString("=== 执行 /import ===\n")
	if importOut != "" {
		logBuf.WriteString(importOut + "\n")
	}
	lowerOut := strings.ToLower(importOut)
	if importErr != nil || strings.Contains(lowerOut, "script error") || strings.Contains(lowerOut, "failure:") || strings.Contains(lowerOut, "syntax error") {
		res.Error = fmt.Sprintf("导入执行返回错误，请检查输出日志（如有备份可通过 %s.backup 恢复）", res.BackupName)
		res.Output = logBuf.String()
		return res, nil
	}
	res.Executed = true
	res.OK = true
	res.Output = logBuf.String()
	return res, nil
}
