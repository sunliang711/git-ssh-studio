package sshcfg

import (
	"errors"
	"fmt"
	"regexp"
	"strings"
)

var validAlias = regexp.MustCompile(`^[A-Za-z0-9._@-]+$`)

// ValidateAlias ensures a target SSH alias cannot inject CLI flags into ssh or scp.
func ValidateAlias(alias string) (string, error) {
	a := strings.TrimSpace(alias)
	if a == "" {
		return "", errors.New("请选择或填写目标 SSH 主机别名")
	}
	if strings.HasPrefix(a, "-") || !validAlias.MatchString(a) {
		return "", fmt.Errorf("无效的 SSH 主机别名: %q", alias)
	}
	return a, nil
}
