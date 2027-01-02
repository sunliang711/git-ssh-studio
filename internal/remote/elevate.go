package remote

import (
	_ "embed"
	"errors"
	"io"
	"strings"
)

// ElevateFunction defines the shell function that runs a script as root. It needs Prelude.
//
//go:embed elevate.sh
var ElevateFunction string

// Privilege is how the login user can become root.
type Privilege string

const (
	PrivilegeRoot     Privilege = "root"     // logged in as root
	PrivilegeSudo     Privilege = "sudo"     // sudo without a password
	PrivilegePassword Privilege = "password" // sudo asks for a password
	PrivilegeNone     Privilege = "none"
)

// PasswordInput is the standard input that answers sudo once.
func PasswordInput(password string) (io.Reader, error) {
	if strings.ContainsAny(password, "\r\n\x00") {
		return nil, errors.New("密码不能包含换行")
	}
	return strings.NewReader(password + "\n"), nil
}
