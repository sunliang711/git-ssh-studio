// Command gsctl runs the local Git & SSH configuration studio (Web UI + CLI diagnostics).
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"runtime"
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

func runServe(args []string) {
	fs := flag.NewFlagSet("serve", flag.ExitOnError)
	port := fs.Int("port", 17890, "local HTTP listen port on 127.0.0.1 (0 for random port)")
	noOpen := fs.Bool("no-open", false, "do not open browser automatically")
	_ = fs.Parse(args)

	p, err := paths.Discover("")
	if err != nil {
		fmt.Fprintf(os.Stderr, "discover paths: %v\n", err)
		os.Exit(1)
	}
	app := server.NewApp(p)

	addr := fmt.Sprintf("127.0.0.1:%d", *port)
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		fmt.Fprintf(os.Stderr, "listen %s: %v\n", addr, err)
		os.Exit(1)
	}
	url := "http://" + ln.Addr().String()
	fmt.Printf("gsctl 已启动: %s\n按 Ctrl+C 退出\n", url)

	if !*noOpen {
		go func() {
			time.Sleep(250 * time.Millisecond)
			openBrowser(url)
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
  gsctl [serve] [--port 17890] [--no-open]   启动本地前后端一体服务
  gsctl doctor                              在终端执行环境体检
  gsctl ros <subcommand> [options]          RouterOS 端口映射与初始化脚本工具
  gsctl version                             查看版本
`)
}
