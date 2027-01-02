package gitcfg

import (
	"fmt"
	"strings"
)

// SigningOps lists the settings that make up a signing mode. An empty signing key is left alone, because
// another config file may provide it.
func SigningOps(req SwitchSigningRequest, onePasswordProgram string) ([]ConfigOp, error) {
	var ops []ConfigOp
	set := func(section, subsection, key, value string) {
		if value = strings.TrimSpace(value); value != "" {
			ops = append(ops, ConfigOp{Action: "set", Section: section, Subsection: subsection, Key: key, Value: value})
		}
	}
	unset := func(section, subsection, key string) {
		ops = append(ops, ConfigOp{Action: "delete", Section: section, Subsection: subsection, Key: key})
	}

	switch req.Mode {
	case "1password", "local":
		set("commit", "", "gpgsign", "true")
		set("gpg", "", "format", "ssh")
		set("user", "", "signingkey", req.SigningKey)
		if req.Mode == "local" {
			unset("gpg", "ssh", "program")
			break
		}
		if strings.TrimSpace(req.SSHProgram) != "" {
			onePasswordProgram = req.SSHProgram
		}
		set("gpg", "ssh", "program", onePasswordProgram)
	case "gpg":
		set("commit", "", "gpgsign", "true")
		unset("gpg", "", "format")
		set("user", "", "signingkey", req.SigningKey)
		set("gpg", "", "program", req.GPGProgram)
	case "disabled":
		set("commit", "", "gpgsign", "false")
	default:
		return nil, fmt.Errorf("不支持的签名模式: %q", req.Mode)
	}
	if req.TagGpgSign != nil {
		set("tag", "", "gpgsign", fmt.Sprint(*req.TagGpgSign))
	}
	set("gpg", "ssh", "allowedSignersFile", req.AllowedSignersFile)
	return ops, nil
}
