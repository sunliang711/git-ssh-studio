package main

import (
	"bufio"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"

	"git-ssh-studio/internal/paths"
	"git-ssh-studio/internal/ros"
	"git-ssh-studio/internal/safefs"
)

func runROS(args []string) {
	p, err := paths.Discover("")
	if err != nil {
		fmt.Fprintf(os.Stderr, "discover paths: %v\n", err)
		os.Exit(1)
	}
	if err := executeROS(args, p, os.Stdout, os.Stderr, os.Stdin); err != nil {
		fmt.Fprintf(os.Stderr, "%v\n", err)
		os.Exit(1)
	}
}

func executeROS(args []string, p *paths.Paths, stdout, stderr io.Writer, stdin io.Reader) error {
	if len(args) == 0 {
		printROSUsage(stdout, p)
		return nil
	}
	switch args[0] {
	case "port-mapping", "pm":
		return runROSPortMapping(args[1:], p, stdout)
	case "setup":
		return runROSSetup(args[1:], p, stdout, stderr, stdin)
	case "config-template":
		return runROSConfigTemplate(args[1:], stdout, stderr)
	case "help", "-h", "--help":
		printROSUsage(stdout, p)
		return nil
	default:
		printROSUsage(stderr, p)
		return fmt.Errorf("unknown ros subcommand: %s", args[0])
	}
}

func newROSService(p *paths.Paths) *ros.Service {
	sfs := &safefs.Manager{
		BackupDir:       p.BackupDir,
		IsSensitivePath: p.IsSensitivePath,
	}
	return &ros.Service{Paths: p, SafeFS: sfs}
}

func runROSPortMapping(args []string, p *paths.Paths, stdout io.Writer) error {
	fs := flag.NewFlagSet("ros port-mapping", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	var cfgFile string
	fs.StringVar(&cfgFile, "c", "", "config file path (default: ~/.local/apps/init/tools/rosScripts/config)")
	fs.StringVar(&cfgFile, "config", "", "config file path (default: ~/.local/apps/init/tools/rosScripts/config)")
	if err := fs.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			_, _ = fmt.Fprintf(stdout, "Usage: gsctl ros port-mapping [-c|--config FILE]\n默认读取配置文件: %s\n", p.ROSConfigFile)
			return nil
		}
		return err
	}
	if fs.NArg() > 0 {
		return fmt.Errorf("unexpected arguments: %v", fs.Args())
	}

	svc := newROSService(p)
	res, err := svc.GeneratePortMappingFromFile(cfgFile)
	if err != nil {
		return err
	}
	_, err = io.WriteString(stdout, res.Script)
	return err
}

func runROSSetup(args []string, p *paths.Paths, stdout, stderr io.Writer, stdin io.Reader) error {
	fs := flag.NewFlagSet("ros setup", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	var cfgFile string
	var overrides ros.SetupConfig

	fs.StringVar(&cfgFile, "c", "", "config file path")
	fs.StringVar(&cfgFile, "config", "", "config file path")
	fs.StringVar(&overrides.Subnet, "subnet", "", "CIDR subnet")
	fs.StringVar(&overrides.PPPoEUser, "pppoe-user", "", "PPPoE user")
	fs.StringVar(&overrides.PPPoEPassword, "pppoe-password", "", "PPPoE password")
	fs.StringVar(&overrides.EmailUser, "email-user", "", "email user")
	fs.StringVar(&overrides.EmailPassword, "email-password", "", "email password")
	fs.StringVar(&overrides.EmailHost, "email-host", "", "email SMTP host")
	fs.StringVar(&overrides.SSHPort, "ssh-port", "", "SSH port")
	fs.StringVar(&overrides.WWWPort, "www-port", "", "WWW port")
	fs.StringVar(&overrides.WinboxPort, "winbox-port", "", "Winbox port")
	fs.StringVar(&overrides.AdminUser, "admin-user", "", "admin username")
	fs.StringVar(&overrides.AdminUserPassword, "admin-user-password", "", "admin password")
	fs.StringVar(&overrides.DNSServer, "dns-server", "", "DNS servers")
	fs.StringVar(&overrides.BrName, "br-name", "", "bridge name")
	fs.StringVar(&overrides.PoolName, "pool-name", "", "DHCP pool name")
	fs.StringVar(&overrides.PPPoEName, "pppoe-name", "", "PPPoE interface name")

	if err := fs.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			printROSSetupHelp(stdout, p)
			return nil
		}
		return err
	}
	if fs.NArg() > 0 {
		return fmt.Errorf("unexpected arguments: %v", fs.Args())
	}

	envCfg := ros.SetupConfig{
		Subnet:            os.Getenv("subnet"),
		DNSServer:         os.Getenv("dnsServer"),
		SSHPort:           os.Getenv("sshPort"),
		WWWPort:           os.Getenv("wwwPort"),
		WinboxPort:        os.Getenv("winboxPort"),
		AdminUser:         os.Getenv("adminUser"),
		AdminUserPassword: os.Getenv("adminUserPassword"),
		PPPoEUser:         os.Getenv("pppoeUser"),
		PPPoEPassword:     os.Getenv("pppoePassword"),
		EmailHost:         os.Getenv("emailHost"),
		EmailUser:         os.Getenv("emailUser"),
		EmailPassword:     os.Getenv("emailPassword"),
		BrName:            os.Getenv("brName"),
		PoolName:          os.Getenv("poolName"),
		PPPoEName:         os.Getenv("pppoeName"),
	}

	svc := newROSService(p)
	explicitConfig := strings.TrimSpace(cfgFile) != ""
	resolvedPath := svc.ResolveConfigPath(cfgFile)

	// Load config file: explicit -c is required; otherwise load default same-dir config if it exists.
	fileCfg := ros.SetupConfig{}
	if raw, err := os.ReadFile(resolvedPath); err == nil {
		parsed, parseErr := ros.ParseConfig(string(raw), explicitConfig)
		if parseErr != nil {
			return parseErr
		}
		fileCfg = parsed.Setup
	} else if explicitConfig || !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("读取配置文件 %s 失败: %w", resolvedPath, err)
	}

	merged := mergeThree(envCfg, fileCfg, overrides)

	// Prompt interactively when stdin is a terminal and required fields are missing.
	if isTerminalReader(stdin) {
		reader := bufio.NewReader(stdin)
		if merged.AdminUserPassword == "" {
			v, err := promptInput(reader, stderr, "adminUserPassword: ", true)
			if err != nil {
				return err
			}
			merged.AdminUserPassword = v
		}
		if merged.PPPoEUser == "" {
			v, err := promptInput(reader, stderr, "pppoeUser: ", false)
			if err != nil {
				return err
			}
			merged.PPPoEUser = v
		}
		if merged.PPPoEPassword == "" {
			v, err := promptInput(reader, stderr, "pppoePassword: ", true)
			if err != nil {
				return err
			}
			merged.PPPoEPassword = v
		}
	}

	res, err := ros.GenerateSetup(merged)
	if err != nil {
		return err
	}

	_, _ = fmt.Fprintf(stderr, "run '/system/reset-configuration no-defaults=yes skip-backup=yes' to reset routerOS\n")
	_, _ = fmt.Fprintf(stderr, "hostMin: %s\nhostMax: %s\nnetmask: %d\nadminIP: %s\ngateway: %s\ndhcpNetwork: %s\ndhcpRange: %s\n",
		res.Network.HostMin, res.Network.HostMax, res.Network.NetmaskPrefix,
		res.Network.AdminIP, res.Network.Gateway, res.Network.DHCPNetwork, res.Network.DHCPRange)
	if _, err := io.WriteString(stdout, res.Script); err != nil {
		return err
	}
	_, _ = fmt.Fprintf(stderr, "setup will run after RouterOS reset imports it\n")
	return nil
}

func mergeThree(envCfg, fileCfg, flagCfg ros.SetupConfig) ros.SetupConfig {
	pick := func(a, b, c string) string {
		if c != "" {
			return c
		}
		if b != "" {
			return b
		}
		return a
	}
	return ros.SetupConfig{
		Subnet:            pick(envCfg.Subnet, fileCfg.Subnet, flagCfg.Subnet),
		DNSServer:         pick(envCfg.DNSServer, fileCfg.DNSServer, flagCfg.DNSServer),
		SSHPort:           pick(envCfg.SSHPort, fileCfg.SSHPort, flagCfg.SSHPort),
		WWWPort:           pick(envCfg.WWWPort, fileCfg.WWWPort, flagCfg.WWWPort),
		WinboxPort:        pick(envCfg.WinboxPort, fileCfg.WinboxPort, flagCfg.WinboxPort),
		AdminUser:         pick(envCfg.AdminUser, fileCfg.AdminUser, flagCfg.AdminUser),
		AdminUserPassword: pick(envCfg.AdminUserPassword, fileCfg.AdminUserPassword, flagCfg.AdminUserPassword),
		PPPoEUser:         pick(envCfg.PPPoEUser, fileCfg.PPPoEUser, flagCfg.PPPoEUser),
		PPPoEPassword:     pick(envCfg.PPPoEPassword, fileCfg.PPPoEPassword, flagCfg.PPPoEPassword),
		EmailHost:         pick(envCfg.EmailHost, fileCfg.EmailHost, flagCfg.EmailHost),
		EmailUser:         pick(envCfg.EmailUser, fileCfg.EmailUser, flagCfg.EmailUser),
		EmailPassword:     pick(envCfg.EmailPassword, fileCfg.EmailPassword, flagCfg.EmailPassword),
		BrName:            pick(envCfg.BrName, fileCfg.BrName, flagCfg.BrName),
		PoolName:          pick(envCfg.PoolName, fileCfg.PoolName, flagCfg.PoolName),
		PPPoEName:         pick(envCfg.PPPoEName, fileCfg.PPPoEName, flagCfg.PPPoEName),
	}
}

func isTerminalReader(r io.Reader) bool {
	f, ok := r.(*os.File)
	if !ok {
		return false
	}
	info, err := f.Stat()
	if err != nil {
		return false
	}
	return (info.Mode() & os.ModeCharDevice) != 0
}

func promptInput(r *bufio.Reader, stderr io.Writer, prompt string, sensitive bool) (string, error) {
	for {
		_, _ = fmt.Fprint(stderr, prompt)
		if sensitive {
			_ = setEcho(false)
		}
		line, err := r.ReadString('\n')
		if sensitive {
			_ = setEcho(true)
			_, _ = fmt.Fprintln(stderr)
		}
		if err != nil && !errors.Is(err, io.EOF) {
			return "", err
		}
		val := strings.TrimRight(line, "\r\n")
		if val != "" {
			return val, nil
		}
		if errors.Is(err, io.EOF) {
			return "", fmt.Errorf("missing required input for %s", strings.TrimSpace(prompt))
		}
	}
}

func setEcho(enabled bool) error {
	mode := "-echo"
	if enabled {
		mode = "echo"
	}
	cmd := exec.Command("stty", mode)
	cmd.Stdin = os.Stdin
	return cmd.Run()
}

func runROSConfigTemplate(args []string, stdout, stderr io.Writer) error {
	if len(args) > 1 {
		return fmt.Errorf("usage: gsctl ros config-template [FILE]")
	}
	tmpl := ros.ConfigTemplate()
	if len(args) == 0 {
		_, err := io.WriteString(stdout, tmpl)
		return err
	}
	target := args[0]
	if _, err := os.Stat(target); err == nil {
		return fmt.Errorf("config template target already exists: %s", target)
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if err := os.WriteFile(target, []byte(tmpl), 0o600); err != nil {
		return err
	}
	_, _ = fmt.Fprintf(stderr, "Config template written to: %s\n", target)
	return nil
}

func printROSUsage(w io.Writer, p *paths.Paths) {
	_, _ = fmt.Fprintf(w, `gsctl ros - RouterOS 端口映射与初始化脚本工具

用法:
  gsctl ros port-mapping [-c|--config FILE]   生成 DNAT + HairpinNAT 端口映射脚本
  gsctl ros setup [-c|--config FILE] [opts]   生成 RouterOS 初始化配置脚本 (setup.rsc)
  gsctl ros config-template [FILE]            输出或生成 ros-setup 配置模板

默认配置文件 (未传 -c 时读取):
  %s
`, p.ROSConfigFile)
}

func printROSSetupHelp(w io.Writer, p *paths.Paths) {
	_, _ = fmt.Fprintf(w, `用法: gsctl ros setup [-c|--config FILE] [options]

默认配置文件 (若存在且未传 -c): %s

选项:
  -c, --config FILE            指定配置文件
  --subnet CIDR                内网网段 (默认 10.1.0.0/24)
  --dns-server SERVERS         DNS 服务器 (默认 223.5.5.5,114.114.114.114)
  --ssh-port PORT              SSH 端口 (默认 20000)
  --www-port PORT              Web 端口 (默认 8000)
  --winbox-port PORT           Winbox 端口 (默认 8291)
  --admin-user USER            管理员用户名 (默认 userxx1)
  --admin-user-password PASS   管理员密码 (必填)
  --pppoe-user USER            PPPoE 拨号用户名 (必填)
  --pppoe-password PASS        PPPoE 拨号密码 (必填)
  --email-host HOST            SMTP 服务器 (默认 smtp.163.com)
  --email-user USER            发件邮箱 (可选)
  --email-password PASS        邮箱密码 (可选)
  --br-name NAME               网桥名称 (默认 br-lan)
  --pool-name NAME             DHCP 地址池名 (默认 dhcpPool1)
  --pppoe-name NAME            PPPoE 接口名 (默认 pppoe-out1)
`, p.ROSConfigFile)
}
