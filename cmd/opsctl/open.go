package main

import (
	"errors"
	"fmt"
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
		_ = exec.Command("open", url).Start()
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

// findSignInURL returns the address that opens the most recently started page that still runs. One that was
// killed leaves its line behind, so each is tried.
func findSignInURL(p *paths.Paths) (string, error) {
	pages, err := savedPages(p)
	if err != nil {
		return "", err
	}
	client := &http.Client{Timeout: 3 * time.Second}
	for _, page := range slices.Backward(pages) {
		res, err := client.Get(page + "/healthz")
		if err != nil {
			continue
		}
		_ = res.Body.Close()
		token, err := server.LoadToken(p)
		if err != nil {
			return "", err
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
