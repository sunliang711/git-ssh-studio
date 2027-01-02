package gitcfg

import (
	"errors"
	"strings"
)

// ParseAllowedSigners reads the text of an allowed_signers file.
func ParseAllowedSigners(content string) []AllowedSigner {
	list := []AllowedSigner{}
	for _, line := range strings.Split(content, "\n") {
		line = strings.TrimSpace(line)
		fields := strings.Fields(line)
		if strings.HasPrefix(line, "#") || len(fields) < 3 {
			continue
		}
		list = append(list, AllowedSigner{
			Principal: fields[0],
			KeyType:   fields[1],
			PublicKey: fields[2],
			Comment:   strings.Join(fields[3:], " "),
		})
	}
	return list
}

// RenderAllowedSigners writes the list back as the text of an allowed_signers file.
func RenderAllowedSigners(signers []AllowedSigner) (string, error) {
	var sb strings.Builder
	for _, entry := range signers {
		fields := []string{strings.TrimSpace(entry.Principal), strings.TrimSpace(entry.KeyType), strings.TrimSpace(entry.PublicKey)}
		for _, f := range fields {
			if f == "" {
				return "", errors.New("allowed_signers 每条记录都必须包含邮箱、密钥类型与公钥")
			}
		}
		if c := strings.TrimSpace(entry.Comment); c != "" {
			fields = append(fields, c)
		}
		sb.WriteString(strings.Join(fields, " ") + "\n")
	}
	return sb.String(), nil
}
