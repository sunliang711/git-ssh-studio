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

// LoadToken returns the access token that opens the page, and creates it on first use. A token that other
// users could have read is replaced.
func LoadToken(p *paths.Paths) (string, error) {
	file := filepath.Join(p.StateDir, "session-token")
	info, err := os.Lstat(file)
	if err == nil && info.Mode().IsRegular() && info.Mode().Perm()&0o077 == 0 {
		raw, err := os.ReadFile(file)
		if err != nil {
			return "", fmt.Errorf("读取访问令牌失败: %w", err)
		}
		if token := strings.TrimSpace(string(raw)); validToken.MatchString(token) {
			return token, nil
		}
	} else if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return "", fmt.Errorf("读取访问令牌失败: %w", err)
	}
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return "", fmt.Errorf("生成访问令牌失败: %w", err)
	}
	token := hex.EncodeToString(secret)
	if err := os.MkdirAll(p.StateDir, 0o700); err != nil {
		return "", fmt.Errorf("创建目录失败: %w", err)
	}
	if err := safefs.WriteFileAtomic(file, []byte(token+"\n"), 0o600); err != nil {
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

// writeSessionError carries a code, because a wrong profile password is answered with 401 as well.
func writeSessionError(w http.ResponseWriter, msg string) {
	writeJSON(w, http.StatusUnauthorized, map[string]string{"error": msg, "code": "session"})
}
