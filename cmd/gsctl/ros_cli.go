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
	var enableFastTrackFlag bool
	var disableFastTrackFlag bool

	fs.StringVar(&cfgFile, "c", "", "config file path")
	fs.StringVar(&cfgFile, "config", "", "config file path")
	fs.StringVar(&overrides.Subnet, "subnet", "", "CIDR subnet")
	fs.StringVar(&overrides.WanMode, "wan-mode", "", "WAN mode: pppoe or dhcp")
	fs.IntVar(&overrides.WanPort, "wan-port", 0, "WAN ethernet port number (default 1)")
	fs.StringVar(&overrides.PPPoEUser, "pppoe-user", "", "PPPoE user")
	fs.StringVar(&overrides.PPPoEPassword, "pppoe-password", "", "PPPoE password")
	fs.StringVar(&overrides.EmailUser, "email-user", "", "email user")
	fs.StringVar(&overrides.EmailPassword, "email-password", "", "email password")
	fs.StringVar(&overrides.EmailHost, "email-host", "", "email SMTP host")
	fs.StringVar(&overrides.EmailPort, "email-port", "", "email SMTP port")
	fs.StringVar(&overrides.EmailTLS, "email-tls", "", "email TLS mode (starttls|yes|no)")
	fs.StringVar(&overrides.SSHPort, "ssh-port", "", "SSH port")
	fs.StringVar(&overrides.WWWPort, "www-port", "", "WWW port")
	fs.StringVar(&overrides.WinboxPort, "winbox-port", "", "Winbox port")
	fs.StringVar(&overrides.AdminUser, "admin-user", "", "admin username")
	fs.StringVar(&overrides.AdminUserPassword, "admin-user-password", "", "admin password")
	fs.StringVar(&overrides.DNSServer, "dns-server", "", "DNS servers")
	fs.StringVar(&overrides.DNSCacheSize, "dns-cache-size", "", "DNS cache size (default 10M -> 10240KiB)")
	fs.StringVar(&overrides.BrName, "br-name", "", "bridge name")
	fs.StringVar(&overrides.PoolName, "pool-name", "", "DHCP pool name")
	fs.StringVar(&overrides.PPPoEName, "pppoe-name", "", "PPPoE interface name")
	fs.BoolVar(&enableFastTrackFlag, "enable-fasttrack", false, "enable FastTrack acceleration (default true)")
	fs.BoolVar(&disableFastTrackFlag, "disable-fasttrack", false, "disable FastTrack acceleration")
	fs.BoolVar(&overrides.EnableIPv6, "enable-ipv6", false, "enable IPv6 (DHCPv6 PD + SLAAC + firewall)")
	fs.StringVar(&overrides.IPv6PoolName, "ipv6-pool", "", "IPv6 pool name (default v6Pool)")
	fs.IntVar(&overrides.IPv6PrefixLength, "ipv6-prefix-len", 0, "IPv6 pool prefix length (default 64)")
	fs.IntVar(&overrides.IPv6NDMTU, "ipv6-nd-mtu", 0, "IPv6 ND MTU (default 1492 for PPPoE)")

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
	fs.Visit(func(f *flag.Flag) {
		switch f.Name {
		case "enable-fasttrack":
			overrides.EnableFastTrack = ros.BoolPtr(enableFastTrackFlag)
		case "disable-fasttrack":
			if disableFastTrackFlag {
				overrides.EnableFastTrack = ros.BoolPtr(false)
			}
		}
	})

	envCfg := ros.SetupConfig{
		Subnet:            os.Getenv("subnet"),
		DNSServer:         os.Getenv("dnsServer"),
		DNSCacheSize:      os.Getenv("dnsCacheSize"),
		WanMode:           os.Getenv("wanMode"),
		SSHPort:           os.Getenv("sshPort"),
		WWWPort:           os.Getenv("wwwPort"),
		WinboxPort:        os.Getenv("winboxPort"),
		AdminUser:         os.Getenv("adminUser"),
		AdminUserPassword: os.Getenv("adminUserPassword"),
		PPPoEUser:         os.Getenv("pppoeUser"),
		PPPoEPassword:     os.Getenv("pppoePassword"),
		EmailHost:         os.Getenv("emailHost"),
		EmailPort:         os.Getenv("emailPort"),
		EmailTLS:          os.Getenv("emailTLS"),
		EmailUser:         os.Getenv("emailUser"),
		EmailPassword:     os.Getenv("emailPassword"),
		BrName:            os.Getenv("brName"),
		PoolName:          os.Getenv("poolName"),
		PPPoEName:         os.Getenv("pppoeName"),
		IPv6PoolName:      os.Getenv("ipv6PoolName"),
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
		effectiveMode := strings.ToLower(strings.TrimSpace(merged.WanMode))
		if effectiveMode == "" {
			effectiveMode = ros.WanModePPPoE
		}
		if merged.AdminUserPassword == "" {
			v, err := promptInput(reader, stderr, "adminUserPassword: ", true)
			if err != nil {
				return err
			}
			merged.AdminUserPassword = v
		}
		if effectiveMode == ros.WanModePPPoE {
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
	pickStr := func(a, b, c string) string {
		if c != "" {
			return c
		}
		if b != "" {
			return b
		}
		return a
	}
	pickInt := func(a, b, c int) int {
		if c != 0 {
			return c
		}
		if b != 0 {
			return b
		}
		return a
	}
	pickBoolPtr := func(a, b, c *bool) *bool {
		if c != nil {
			return c
		}
		if b != nil {
			return b
		}
		return a
	}
	return ros.SetupConfig{
		Subnet:              pickStr(envCfg.Subnet, fileCfg.Subnet, flagCfg.Subnet),
		DNSServer:           pickStr(envCfg.DNSServer, fileCfg.DNSServer, flagCfg.DNSServer),
		DNSCacheSize:        pickStr(envCfg.DNSCacheSize, fileCfg.DNSCacheSize, flagCfg.DNSCacheSize),
		BrName:              pickStr(envCfg.BrName, fileCfg.BrName, flagCfg.BrName),
		PoolName:            pickStr(envCfg.PoolName, fileCfg.PoolName, flagCfg.PoolName),
		LeaseTime:           pickStr(envCfg.LeaseTime, fileCfg.LeaseTime, flagCfg.LeaseTime),
		WanPort:             pickInt(envCfg.WanPort, fileCfg.WanPort, flagCfg.WanPort),
		WanEthName:          pickStr(envCfg.WanEthName, fileCfg.WanEthName, flagCfg.WanEthName),
		WanMode:             pickStr(envCfg.WanMode, fileCfg.WanMode, flagCfg.WanMode),
		PPPoEUser:           pickStr(envCfg.PPPoEUser, fileCfg.PPPoEUser, flagCfg.PPPoEUser),
		PPPoEPassword:       pickStr(envCfg.PPPoEPassword, fileCfg.PPPoEPassword, flagCfg.PPPoEPassword),
		PPPoEName:           pickStr(envCfg.PPPoEName, fileCfg.PPPoEName, flagCfg.PPPoEName),
		AdminUser:           pickStr(envCfg.AdminUser, fileCfg.AdminUser, flagCfg.AdminUser),
		AdminUserPassword:   pickStr(envCfg.AdminUserPassword, fileCfg.AdminUserPassword, flagCfg.AdminUserPassword),
		DisableDefaultAdmin: pickBoolPtr(envCfg.DisableDefaultAdmin, fileCfg.DisableDefaultAdmin, flagCfg.DisableDefaultAdmin),
		EnableServices:      pickBoolPtr(envCfg.EnableServices, fileCfg.EnableServices, flagCfg.EnableServices),
		SSHPort:             pickStr(envCfg.SSHPort, fileCfg.SSHPort, flagCfg.SSHPort),
		WWWPort:             pickStr(envCfg.WWWPort, fileCfg.WWWPort, flagCfg.WWWPort),
		WinboxPort:          pickStr(envCfg.WinboxPort, fileCfg.WinboxPort, flagCfg.WinboxPort),
		SSHLanOnly:          pickBoolPtr(envCfg.SSHLanOnly, fileCfg.SSHLanOnly, flagCfg.SSHLanOnly),
		WWWLanOnly:          pickBoolPtr(envCfg.WWWLanOnly, fileCfg.WWWLanOnly, flagCfg.WWWLanOnly),
		WinboxLanOnly:       pickBoolPtr(envCfg.WinboxLanOnly, fileCfg.WinboxLanOnly, flagCfg.WinboxLanOnly),
		DisableLegacySvcs:   pickBoolPtr(envCfg.DisableLegacySvcs, fileCfg.DisableLegacySvcs, flagCfg.DisableLegacySvcs),
		EnableFirewall:      pickBoolPtr(envCfg.EnableFirewall, fileCfg.EnableFirewall, flagCfg.EnableFirewall),
		LanListName:         pickStr(envCfg.LanListName, fileCfg.LanListName, flagCfg.LanListName),
		EnableDDNS:          pickBoolPtr(envCfg.EnableDDNS, fileCfg.EnableDDNS, flagCfg.EnableDDNS),
		EnableUPnPDrop:      pickBoolPtr(envCfg.EnableUPnPDrop, fileCfg.EnableUPnPDrop, flagCfg.EnableUPnPDrop),
		EnableFastTrack:     pickBoolPtr(envCfg.EnableFastTrack, fileCfg.EnableFastTrack, flagCfg.EnableFastTrack),
		EnableIPv6:          envCfg.EnableIPv6 || fileCfg.EnableIPv6 || flagCfg.EnableIPv6,
		IPv6PoolName:        pickStr(envCfg.IPv6PoolName, fileCfg.IPv6PoolName, flagCfg.IPv6PoolName),
		IPv6PrefixLength:    pickInt(envCfg.IPv6PrefixLength, fileCfg.IPv6PrefixLength, flagCfg.IPv6PrefixLength),
		IPv6Interface:       pickStr(envCfg.IPv6Interface, fileCfg.IPv6Interface, flagCfg.IPv6Interface),
		IPv6NDMTU:           pickInt(envCfg.IPv6NDMTU, fileCfg.IPv6NDMTU, flagCfg.IPv6NDMTU),
		IPv6NDAdvertiseDNS:  pickBoolPtr(envCfg.IPv6NDAdvertiseDNS, fileCfg.IPv6NDAdvertiseDNS, flagCfg.IPv6NDAdvertiseDNS),
		IPv6EnableFirewall:  pickBoolPtr(envCfg.IPv6EnableFirewall, fileCfg.IPv6EnableFirewall, flagCfg.IPv6EnableFirewall),
		IPv6DropNonLAN:      pickBoolPtr(envCfg.IPv6DropNonLAN, fileCfg.IPv6DropNonLAN, flagCfg.IPv6DropNonLAN),
		EnableEmail:         pickBoolPtr(envCfg.EnableEmail, fileCfg.EnableEmail, flagCfg.EnableEmail),
		EmailHost:           pickStr(envCfg.EmailHost, fileCfg.EmailHost, flagCfg.EmailHost),
		EmailPort:           pickStr(envCfg.EmailPort, fileCfg.EmailPort, flagCfg.EmailPort),
		EmailTLS:            pickStr(envCfg.EmailTLS, fileCfg.EmailTLS, flagCfg.EmailTLS),
		EmailUser:           pickStr(envCfg.EmailUser, fileCfg.EmailUser, flagCfg.EmailUser),
		EmailPassword:       pickStr(envCfg.EmailPassword, fileCfg.EmailPassword, flagCfg.EmailPassword),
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
  --dns-server SERVERS         DNS 服务器 (默认 223.5.5.5,119.29.29.29)
  --dns-cache-size SIZE        DNS 缓存大小 (默认 10M，自动换算为 10240KiB)
  --wan-mode MODE              外网接入方式: pppoe 或 dhcp (默认 pppoe)
  --wan-port N                 WAN 物理口序号 (默认 1)
  --ssh-port PORT              SSH 端口 (默认 20000)
  --www-port PORT              Web 端口 (默认 8000)
  --winbox-port PORT           Winbox 端口 (默认 8291)
  --admin-user USER            管理员用户名 (默认 userxx1)
  --admin-user-password PASS   管理员密码 (必填)
  --pppoe-user USER            PPPoE 拨号用户名 (wan-mode=pppoe 时必填)
  --pppoe-password PASS        PPPoE 拨号密码 (wan-mode=pppoe 时必填)
  --email-host HOST            SMTP 服务器 (默认 smtp.163.com)
  --email-port PORT            SMTP 端口 (可选)
  --email-tls MODE             SMTP TLS 模式: starttls/yes/no (可选)
  --email-user USER            发件邮箱 (可选)
  --email-password PASS        邮箱密码 (可选)
  --br-name NAME               网桥名称 (默认 br-lan)
  --pool-name NAME             DHCP 地址池名 (默认 dhcpPool1)
  --pppoe-name NAME            PPPoE 接口名 (默认 pppoe-out1)
  --enable-fasttrack           开启 FastTrack 加速 (默认开启，同时开启 IPv6 时附带 fasttrack6)
  --disable-fasttrack          关闭 FastTrack 加速
  --enable-ipv6                开启 IPv6 (DHCPv6 PD + SLAAC + 防火墙)
  --ipv6-pool NAME             IPv6 地址池名 (默认 v6Pool)
  --ipv6-prefix-len N          IPv6 前缀长度 (默认 64)
  --ipv6-nd-mtu N              IPv6 ND MTU (PPPoE 默认 1492)
`, p.ROSConfigFile)
}
