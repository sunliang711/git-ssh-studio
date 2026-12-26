// Command gsctl runs the local Git & SSH configuration studio (Web UI + CLI diagnostics).
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"

	"git-ssh-studio/internal/paths"
	"git-ssh-studio/internal/server"
)

const version = "v0.1.0"

func main() {
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "serve", "ui":
			runServe(os.Args[2:])
			return
		case "doctor":
			runDoctor()
			return
		case "ros":
			runROS(os.Args[2:])
			return
		case "version", "-v", "--version":
			fmt.Println("gsctl", version)
			return
		case "help", "-h", "--help":
			printUsage()
			return
		}
	}
	runServe(os.Args[1:])
}

type serveOptions struct {
	listenHost string
	addr       string
	noOpen     bool
}

func parseServeArgs(args []string, errOut io.Writer) (serveOptions, error) {
	fs := flag.NewFlagSet("serve", flag.ContinueOnError)
	if errOut != nil {
		fs.SetOutput(errOut)
	}
	host := fs.String("host", "127.0.0.1", "HTTP listen host/IP (e.g. 127.0.0.1, 0.0.0.0)")
	port := fs.Int("port", 17890, "HTTP listen port (0 for random port)")
	listen := fs.String("listen", "", "HTTP listen address (host or host:port, overrides --host/--port)")
	noOpen := fs.Bool("no-open", false, "do not open browser automatically")
	if err := fs.Parse(args); err != nil {
		return serveOptions{}, err
	}

	seen := make(map[string]bool)
	fs.Visit(func(f *flag.Flag) {
		seen[f.Name] = true
	})

	if *port < 0 || *port > 65535 {
		return serveOptions{}, fmt.Errorf("invalid port %d: must be between 0 and 65535", *port)
	}

	if seen["listen"] {
		if seen["host"] {
			return serveOptions{}, errors.New("--listen cannot be used together with --host")
		}
		listenHost, addr, err := resolveHostOrAddr(*listen, *port, seen["port"], "--listen")
		if err != nil {
			return serveOptions{}, err
		}
		return serveOptions{listenHost: listenHost, addr: addr, noOpen: *noOpen}, nil
	}

	listenHost, addr, err := resolveHostOrAddr(*host, *port, seen["port"], "--host")
	if err != nil {
		return serveOptions{}, err
	}
	return serveOptions{listenHost: listenHost, addr: addr, noOpen: *noOpen}, nil
}

func resolveHostOrAddr(raw string, defaultPort int, portExplicit bool, flagName string) (string, string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", "", fmt.Errorf("%s cannot be empty", flagName)
	}
	if h, pStr, err := net.SplitHostPort(trimmed); err == nil {
		if portExplicit {
			return "", "", fmt.Errorf("%s already specifies a port and cannot be used with --port", flagName)
		}
		p, err := strconv.Atoi(pStr)
		if err != nil || p < 0 || p > 65535 {
			return "", "", fmt.Errorf("invalid port %q in %s: must be between 0 and 65535", pStr, flagName)
		}
		listenHost := strings.Trim(h, "[]")
		if listenHost == "" {
			listenHost = "::"
		}
		return listenHost, net.JoinHostPort(strings.Trim(h, "[]"), strconv.Itoa(p)), nil
	}

	unbracketed := strings.Trim(trimmed, "[]")
	if strings.Contains(trimmed, ":") && net.ParseIP(unbracketed) == nil {
		return "", "", fmt.Errorf("invalid address %q for %s", raw, flagName)
	}
	if unbracketed == "" {
		return "", "", fmt.Errorf("%s cannot be empty", flagName)
	}
	return unbracketed, net.JoinHostPort(unbracketed, strconv.Itoa(defaultPort)), nil
}

func formatStartupURLs(boundAddr string) (listenURL, browserURL string) {
	listenURL = "http://" + boundAddr
	host, port, err := net.SplitHostPort(boundAddr)
	if err != nil {
		return listenURL, listenURL
	}
	if ip := net.ParseIP(host); ip != nil && ip.IsUnspecified() {
		if ip.To4() != nil {
			return listenURL, "http://127.0.0.1:" + port
		}
		return listenURL, "http://[::1]:" + port
	}
	return listenURL, listenURL
}

func runServe(args []string) {
	opts, err := parseServeArgs(args, os.Stderr)
	if err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return
		}
		fmt.Fprintf(os.Stderr, "%v\n", err)
		os.Exit(2)
	}

	p, err := paths.Discover("")
	if err != nil {
		fmt.Fprintf(os.Stderr, "discover paths: %v\n", err)
		os.Exit(1)
	}
	app := server.NewApp(p)
	app.ListenHost = opts.listenHost

	ln, err := net.Listen("tcp", opts.addr)
	if err != nil {
		fmt.Fprintf(os.Stderr, "listen %s: %v\n", opts.addr, err)
		os.Exit(1)
	}
	listenURL, browserURL := formatStartupURLs(ln.Addr().String())
	if browserURL != listenURL {
		fmt.Printf("gsctl 已启动: %s (本机访问: %s)\n按 Ctrl+C 退出\n", listenURL, browserURL)
	} else {
		fmt.Printf("gsctl 已启动: %s\n按 Ctrl+C 退出\n", listenURL)
	}

	if !opts.noOpen {
		go func() {
			time.Sleep(250 * time.Millisecond)
			openBrowser(browserURL)
		}()
	}

	srv := &http.Server{
		Handler:           app.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutdownCtx)
	}()

	if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
		fmt.Fprintf(os.Stderr, "server error: %v\n", err)
		os.Exit(1)
	}
}

func runDoctor() {
	p, err := paths.Discover("")
	if err != nil {
		fmt.Fprintf(os.Stderr, "discover paths: %v\n", err)
		os.Exit(1)
	}
	app := server.NewApp(p)
	rep, err := app.Doctor.Run()
	if err != nil {
		fmt.Fprintf(os.Stderr, "doctor failed: %v\n", err)
		os.Exit(1)
	}
	fmt.Printf("体检结果: %d 通过, %d 警告, %d 错误\n\n", rep.Counts.OK, rep.Counts.Warn, rep.Counts.Error)
	for _, c := range rep.Checks {
		tag := "OK  "
		switch c.Status {
		case "warn":
			tag = "WARN"
		case "error":
			tag = "ERR "
		}
		fmt.Printf("[%s] (%s) %s\n       %s\n", tag, c.Category, c.Title, c.Detail)
		if c.Suggestion != "" {
			fmt.Printf("       建议: %s\n", c.Suggestion)
		}
		if c.Command != "" {
			fmt.Printf("       %s\n", c.Command)
		}
	}
	if rep.Counts.Error > 0 {
		os.Exit(1)
	}
}

func openBrowser(url string) {
	if runtime.GOOS == "darwin" {
		_ = exec.Command("open", url).Start()
	}
}

func printUsage() {
	fmt.Print(`gsctl - Git & SSH 本地配置管理台

用法:
  gsctl [serve] [--host 127.0.0.1] [--port 17890] [--listen ADDR] [--no-open]   启动前后端一体服务
  gsctl doctor                                                                  在终端执行环境体检
  gsctl ros <subcommand> [options]                                              RouterOS 端口映射与初始化脚本工具
  gsctl version                                                                 查看版本
`)
}
