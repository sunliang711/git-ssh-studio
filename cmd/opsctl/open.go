package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"time"

	"ops-studio/internal/paths"
	"ops-studio/internal/safefs"
	"ops-studio/internal/server"
)

const canOpenBrowser = runtime.GOOS == "darwin"

func openBrowser(url string) {
	if canOpenBrowser {
		_ = exec.Command("open", url).Run()
	}
}

// signInURL carries the token behind the #, which browsers keep to themselves instead of sending it along.
func signInURL(page, token string) string {
	return page + "/#session=" + token
}

func pagesFile(p *paths.Paths) string {
	return filepath.Join(p.StateDir, "page-addresses")
}

// rememberPage saves where the page is, so that `opsctl open` finds it on any port. Several opsctl can run at
// once, so each one adds its own line, and the returned function takes only that line away.
func rememberPage(p *paths.Paths, page string) (forget func(), err error) {
	if err := changePages(p, func(others []string) []string { return append(others, page) }, page); err != nil {
		return nil, err
	}
	return func() {
		_ = changePages(p, func(others []string) []string { return others }, page)
	}, nil
}

// changePages rewrites the list with what edit makes of the lines other than page.
func changePages(p *paths.Paths, edit func(others []string) []string, page string) error {
	pages, err := savedPages(p)
	if err != nil {
		return err
	}
	pages = edit(slices.DeleteFunc(pages, func(s string) bool { return s == page }))
	if len(pages) == 0 {
		return os.Remove(pagesFile(p))
	}
	if err := safefs.WriteFileAtomic(pagesFile(p), []byte(strings.Join(pages, "\n")+"\n"), 0o600); err != nil {
		return fmt.Errorf("保存页面地址失败: %w", err)
	}
	return nil
}

func savedPages(p *paths.Paths) ([]string, error) {
	raw, err := os.ReadFile(pagesFile(p))
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, fmt.Errorf("读取页面地址失败: %w", err)
	}
	return strings.Fields(string(raw)), nil
}

// isOpsctl reports whether opsctl answers behind a page. Another program may have taken over the port of one that
// was killed, and must not get to see the token. A development server passes the API on, too.
func isOpsctl(page string) bool {
	client := &http.Client{
		Timeout:       3 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	res, err := client.Get(page + "/api/session")
	if err != nil {
		return false
	}
	defer func() { _ = res.Body.Close() }()
	var body struct {
		Code string `json:"code"`
	}
	err = json.NewDecoder(io.LimitReader(res.Body, 1<<10)).Decode(&body)
	return err == nil && res.StatusCode == http.StatusUnauthorized && body.Code == server.CodeSession
}

// findSignInURL returns the address that opens the most recently started page that still runs. One that was
// killed leaves its line behind, so each is tried.
func findSignInURL(p *paths.Paths) (string, error) {
	pages, err := savedPages(p)
	if err != nil {
		return "", err
	}
	for _, page := range slices.Backward(pages) {
		if !isOpsctl(page) {
			continue
		}
		// A new token would not be the one that the running opsctl knows.
		token, err := server.ReadToken(p)
		if err != nil {
			return "", fmt.Errorf("%w，请重新启动 opsctl", err)
		}
		return signInURL(page, token), nil
	}
	return "", errors.New("opsctl 没有在运行，请先运行 opsctl（开发模式还要启动前端）")
}

func runOpen() {
	p, err := paths.Discover("")
	if err == nil {
		var url string
		if url, err = findSignInURL(p); err == nil {
			fmt.Println(url)
			openBrowser(url)
			return
		}
	}
	fmt.Fprintln(os.Stderr, err)
	os.Exit(1)
}
