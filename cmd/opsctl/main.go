// Command opsctl runs the local ops console (Web UI + CLI diagnostics).
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"ops-studio/internal/paths"
	"ops-studio/internal/server"
)

var version = "v0.1.0"

func main() {
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "serve", "ui":
			runServe(os.Args[2:])
			return
		case "open":
			runOpen()
			return
		case "doctor":
			runDoctor()
			return
		case "version", "-v", "--version":
			fmt.Println("opsctl", version)
			return
		case "help", "-h", "--help":
			printUsage()
			return
		}
	}
	runServe(os.Args[1:])
}

type serveOptions struct {
	addr      string
	devOrigin string
	noOpen    bool
}

func parseServeArgs(args []string, errOut io.Writer) (serveOptions, error) {
	fs := flag.NewFlagSet("serve", flag.ContinueOnError)
	if errOut != nil {
		fs.SetOutput(errOut)
	}
	host := fs.String("host", "127.0.0.1", "HTTP listen host, this computer only (127.0.0.1, ::1 or localhost)")
	port := fs.Int("port", 17890, "HTTP listen port (0 for random port)")
	listen := fs.String("listen", "", "HTTP listen address (host or host:port, overrides --host/--port)")
	devOrigin := fs.String("dev-origin", "", "address of the front-end dev server, e.g. http://localhost:5173")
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

	raw, flagName := *host, "--host"
	if seen["listen"] {
		if seen["host"] {
			return serveOptions{}, errors.New("--listen cannot be used together with --host")
		}
		raw, flagName = *listen, "--listen"
	}
	addr, err := resolveHostOrAddr(raw, *port, seen["port"], flagName)
	if err != nil {
		return serveOptions{}, err
	}
	if *devOrigin != "" {
		if *devOrigin, err = parseDevOrigin(*devOrigin); err != nil {
			return serveOptions{}, err
		}
	}
	return serveOptions{addr: addr, devOrigin: *devOrigin, noOpen: *noOpen}, nil
}

func resolveHostOrAddr(raw string, defaultPort int, portExplicit bool, flagName string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", fmt.Errorf("%s cannot be empty", flagName)
	}
	host, port := strings.Trim(trimmed, "[]"), defaultPort
	if h, pStr, err := net.SplitHostPort(trimmed); err == nil {
		if portExplicit {
			return "", fmt.Errorf("%s already specifies a port and cannot be used with --port", flagName)
		}
		p, err := strconv.Atoi(pStr)
		if err != nil || p < 0 || p > 65535 {
			return "", fmt.Errorf("invalid port %q in %s: must be between 0 and 65535", pStr, flagName)
		}
		host, port = h, p
	} else if strings.Contains(trimmed, ":") && net.ParseIP(host) == nil {
		return "", fmt.Errorf("invalid address %q for %s", raw, flagName)
	}
	if !server.IsLoopbackHost(host) {
		return "", fmt.Errorf(`%s %s 不能用：opsctl 只接受本机访问，地址只能是 127.0.0.1、::1 或 localhost。

要从另一台电脑打开页面，请用 SSH 隧道：
  1. 在这台电脑上运行 opsctl --no-open --port %d
  2. 在另一台电脑上运行 ssh -L %[3]d:127.0.0.1:%[3]d 用户名@这台电脑
  3. 在这台电脑上运行 opsctl open，把打印的地址粘贴到另一台电脑的浏览器里`, flagName, trimmed, tunnelPort(port))
	}
	return net.JoinHostPort(host, strconv.Itoa(port)), nil
}

// tunnelPort is the port to show in the instructions: a random one is not known yet.
func tunnelPort(port int) int {
	if port == 0 {
		return 17890
	}
	return port
}

// parseDevOrigin checks the address of the dev server and returns it the way browsers send it.
func parseDevOrigin(raw string) (string, error) {
	u, err := url.Parse(strings.TrimSuffix(strings.TrimSpace(raw), "/"))
	if err != nil || u.Scheme != "http" || u.Host == "" || u.User != nil || u.Path != "" || u.RawQuery != "" || u.Fragment != "" {
		return "", fmt.Errorf("--dev-origin %q 无效：要写成 http://localhost:5173 这样的地址", raw)
	}
	if !server.IsLoopbackHost(u.Host) {
		return "", fmt.Errorf("--dev-origin %q 无效：只能是本机地址", raw)
	}
	return "http://" + strings.ToLower(u.Host), nil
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
		fmt.Fprintf(os.Stderr, "启动失败: %v\n", err)
		os.Exit(1)
	}
	app := server.NewApp(p)
	app.DevOrigin = opts.devOrigin
	if app.Token, err = server.LoadToken(p); err != nil {
		fmt.Fprintf(os.Stderr, "启动失败: %v\n", err)
		os.Exit(1)
	}

	ln, err := net.Listen("tcp", opts.addr)
	if err != nil {
		fmt.Fprintf(os.Stderr, "listen %s: %v\n", opts.addr, err)
		os.Exit(1)
	}
	page := "http://" + ln.Addr().String()
	fmt.Printf("opsctl 已启动: %s\n", page)
	if opts.devOrigin != "" {
		page = opts.devOrigin
		fmt.Printf("开发模式，页面在: %s\n", page)
	}
	forget, err := rememberPage(p, page)
	if err != nil {
		fmt.Fprintf(os.Stderr, "启动失败: %v\n", err)
		os.Exit(1)
	}
	defer forget()
	// The address with the token is left out here, because this output may end up in a log file.
	if opts.noOpen || !canOpenBrowser {
		fmt.Println("运行 opsctl open 获取打开页面的地址")
	} else {
		go func() {
			time.Sleep(250 * time.Millisecond)
			openBrowser(signInURL(page, app.Token))
		}()
	}
	fmt.Println("按 Ctrl+C 退出")

	if err := app.Jobs.Resume(context.Background()); err != nil {
		fmt.Fprintf(os.Stderr, "没能接着跟踪上次的任务: %v\n", err)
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
		forget()
		os.Exit(1)
	}
}

func runDoctor() {
	p, err := paths.Discover("")
	if err != nil {
		fmt.Fprintf(os.Stderr, "启动失败: %v\n", err)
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

func printUsage() {
	fmt.Print(`opsctl - Git、SSH、隧道与 RouterOS 本地管理台

用法:
  opsctl [serve] [--host 127.0.0.1] [--port 17890] [--listen ADDR] [--no-open]   启动前后端一体服务，只接受本机访问
  opsctl open                                                                    打印登录地址，在 macOS 上同时打开浏览器
  opsctl doctor                                                                  在终端执行环境体检
  opsctl version                                                                 查看版本

开发前端时加上 --dev-origin http://localhost:5173，允许该地址的页面调用接口。

环境变量:
  OPSCTL_GIT_DIR   Git 档案在各台机器上的安装目录，默认 ~/.config/opsctl/git。修改后要重新应用档案
`)
}
