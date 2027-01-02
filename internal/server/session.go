package server

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"ops-studio/internal/paths"
	"ops-studio/internal/safefs"
)

var validToken = regexp.MustCompile(`^[0-9a-f]{64}$`)

var errNoToken = errors.New("没有可用的访问令牌")

func tokenFile(p *paths.Paths) string { return filepath.Join(p.StateDir, "session-token") }

// ReadToken returns the access token that opens the page. One that other users could have read does not count.
func ReadToken(p *paths.Paths) (string, error) {
	info, err := os.Lstat(tokenFile(p))
	if errors.Is(err, fs.ErrNotExist) {
		return "", errNoToken
	}
	if err != nil {
		return "", fmt.Errorf("读取访问令牌失败: %w", err)
	}
	if !info.Mode().IsRegular() || info.Mode().Perm()&0o077 != 0 {
		return "", errNoToken
	}
	raw, err := os.ReadFile(tokenFile(p))
	if err != nil {
		return "", fmt.Errorf("读取访问令牌失败: %w", err)
	}
	token := strings.TrimSpace(string(raw))
	if !validToken.MatchString(token) {
		return "", errNoToken
	}
	return token, nil
}

// LoadToken returns the access token, and creates it on first use or when there is no usable one.
func LoadToken(p *paths.Paths) (string, error) {
	token, err := ReadToken(p)
	if !errors.Is(err, errNoToken) {
		return token, err
	}
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return "", fmt.Errorf("生成访问令牌失败: %w", err)
	}
	token = hex.EncodeToString(secret)
	if err := os.MkdirAll(p.StateDir, 0o700); err != nil {
		return "", fmt.Errorf("创建目录失败: %w", err)
	}
	// Writing would follow a symbolic link, and put the token wherever it points.
	if err := os.Remove(tokenFile(p)); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return "", fmt.Errorf("保存访问令牌失败: %w", err)
	}
	if err := safefs.WriteFileAtomic(tokenFile(p), []byte(token+"\n"), 0o600); err != nil {
		return "", fmt.Errorf("保存访问令牌失败: %w", err)
	}
	return token, nil
}

// sessionCookie is what a page gets in exchange for the token. It is derived from the token, so sessions
// survive a restart and end when the token is replaced. Browsers share cookies between the ports of a host,
// so the name differs per token: a page tunnelled from another computer must not sign this one out.
func (a *App) sessionCookie() *http.Cookie {
	derive := func(purpose string) string {
		mac := hmac.New(sha256.New, []byte(a.Token))
		mac.Write([]byte(purpose))
		return hex.EncodeToString(mac.Sum(nil))
	}
	return &http.Cookie{
		Name:     "opsctl_" + derive("name")[:12],
		Value:    derive("session"),
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
	}
}

func sameSecret(a, b string) bool {
	return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}

// requireSession guards an endpoint. Without a token nobody gets in.
func (a *App) requireSession(next http.HandlerFunc) http.HandlerFunc {
	want := a.sessionCookie()
	return func(w http.ResponseWriter, r *http.Request) {
		got, err := r.Cookie(want.Name)
		if a.Token == "" || err != nil || !sameSecret(got.Value, want.Value) {
			writeSessionError(w, "会话已失效")
			return
		}
		next(w, r)
	}
}

func (a *App) handleStartSession(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Token string `json:"token"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if a.Token == "" || !sameSecret(req.Token, a.Token) {
		writeSessionError(w, "地址里的令牌不正确")
		return
	}
	http.SetCookie(w, a.sessionCookie())
	a.handleGetSession(w, r)
}

func (a *App) handleGetSession(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// CodeSession marks the answer to a request without a session.
const CodeSession = "session"

// writeSessionError carries a code, because a wrong profile password is answered with 401 as well.
func writeSessionError(w http.ResponseWriter, msg string) {
	writeJSON(w, http.StatusUnauthorized, map[string]string{"error": msg, "code": CodeSession})
}
