// Package ros implements RouterOS port-mapping (portMapping.sh) and router setup (ros-setup.sh) generation.
package ros

import "git-ssh-studio/internal/safefs"

// PortMapping describes one DNAT + HairpinNAT rule entry from `mappings=(...)`.
type PortMapping struct {
	Protocol    string `json:"protocol"`
	DstPort     string `json:"dst_port"`
	ToAddresses string `json:"to_addresses"`
	ToPorts     string `json:"to_ports"`
	Comment     string `json:"comment"`
	SrcAddress  string `json:"src_address"`
}

// PortMappingConfig holds global network settings and DNAT mapping entries.
type PortMappingConfig struct {
	Gateway     string        `json:"gateway"`
	Subnet      string        `json:"subnet"`
	Bridge      string        `json:"bridge"`
	WAN         string        `json:"wan"`
	DynWanTag   string        `json:"dyn_wan_tag"`
	HairpinTag  string        `json:"hairpin_tag"`
	AddressList string        `json:"address_list"`
	Mappings    []PortMapping `json:"mappings"`
}

// WAN mode constants.
const (
	WanModePPPoE = "pppoe"
	WanModeDHCP  = "dhcp"
)

// Setup module identifiers for standalone snippet generation.
const (
	ModuleLanDHCP   = "lan_dhcp"
	ModuleWAN       = "wan"
	ModuleTimeNTP   = "time_ntp"
	ModuleAdmin     = "admin"
	ModuleServices  = "services"
	ModuleSSH       = "ssh"
	ModuleFirewall  = "firewall"
	ModuleFastTrack = "fasttrack"
	ModuleIPv6      = "ipv6"
	ModuleUPnP      = "upnp"
	ModuleLogging   = "logging"
	ModuleConntrack = "conntrack"
	ModuleEmail     = "email"
	ModuleBackup    = "backup"
	ModuleCFDDNS    = "cf_ddns"
	ModuleLanRoutes = "lan_routes"
)

// ExtraServiceConfig configures one optional/legacy RouterOS /ip service entry.
type ExtraServiceConfig struct {
	Name    string `json:"name"`
	Enabled bool   `json:"enabled"`
	Port    string `json:"port,omitempty"`
	LanOnly *bool  `json:"lan_only,omitempty"`
}

// LanRouteConfig configures a cross-subnet bypass route (static route + DHCP Option 121 + raw notrack).
type LanRouteConfig struct {
	DstAddress  string `json:"dst_address"`
	Gateway     string `json:"gateway"`
	Comment     string `json:"comment,omitempty"`
	Option121   *bool  `json:"option_121,omitempty"`
	RawNotrack  *bool  `json:"raw_notrack,omitempty"`
	StaticRoute *bool  `json:"static_route,omitempty"`
}

// StaticRouteConfig configures a custom /ip route entry.
type StaticRouteConfig struct {
	DstAddress   string `json:"dst_address"`
	Gateway      string `json:"gateway"`
	RoutingTable string `json:"routing_table,omitempty"`
	Distance     int    `json:"distance,omitempty"`
	CheckGateway string `json:"check_gateway,omitempty"`
	Comment      string `json:"comment,omitempty"`
}

// SetupConfig holds parameters for RouterOS initial setup script and standalone module snippet generation.
type SetupConfig struct {
	// 全局 · 目标版本与部署安全策略
	TargetROSVersion string `json:"target_ros_version,omitempty"` // "7.18" | "7.22" | "7.25" (default)
	StartupDelaySec  *int   `json:"startup_delay_sec,omitempty"`  // default 10, 0 disables
	SelfDeleteScript *bool  `json:"self_delete_script,omitempty"` // default true
	ScriptFilename   string `json:"script_filename,omitempty"`    // default "setup.rsc"

	// 基础 · 内网与 DHCP
	Subnet        string `json:"subnet"`
	RouterIP      string `json:"router_ip,omitempty"`
	DHCPGateway   string `json:"dhcp_gateway,omitempty"`
	DHCPDNS       string `json:"dhcp_dns,omitempty"`
	DNSServer     string `json:"dns_server"`
	DNSCacheSize  string `json:"dns_cache_size,omitempty"`
	BrName        string `json:"br_name"`
	PoolName      string `json:"pool_name"`
	DHCPPoolStart string `json:"dhcp_pool_start,omitempty"`
	DHCPPoolEnd   string `json:"dhcp_pool_end,omitempty"`
	LeaseTime     string `json:"lease_time,omitempty"`
	WanPort       int    `json:"wan_port,omitempty"`
	WanEthName    string `json:"wan_eth_name,omitempty"`

	// 基础 · 时区与 NTP 对时
	EnableTimeNTP *bool  `json:"enable_time_ntp,omitempty"`
	TimeZone      string `json:"time_zone,omitempty"`
	EnableNTP     *bool  `json:"enable_ntp,omitempty"`
	NTPServers    string `json:"ntp_servers,omitempty"`

	// 基础 · 外网接入 (WAN)
	WanMode           string `json:"wan_mode,omitempty"` // "pppoe" (default) | "dhcp"
	PPPoEUser         string `json:"pppoe_user"`
	PPPoEPassword     string `json:"pppoe_password"`
	PPPoEName         string `json:"pppoe_name"`
	EnableModemAccess bool   `json:"enable_modem_access,omitempty"`
	ModemInterfaceIP  string `json:"modem_interface_ip,omitempty"`

	// 基础 · 管理员账号
	AdminUser           string `json:"admin_user"`
	AdminUserPassword   string `json:"admin_user_password"`
	DisableDefaultAdmin *bool  `json:"disable_default_admin,omitempty"`

	// 高级 · 常见服务端口与访问策略
	EnableServices    *bool                `json:"enable_services,omitempty"`
	SSHPort           string               `json:"ssh_port"`
	WWWPort           string               `json:"www_port"`
	WinboxPort        string               `json:"winbox_port"`
	SSHLanOnly        *bool                `json:"ssh_lan_only,omitempty"`
	WWWLanOnly        *bool                `json:"www_lan_only,omitempty"`
	WinboxLanOnly     *bool                `json:"winbox_lan_only,omitempty"`
	DisableLegacySvcs        *bool                `json:"disable_legacy_svcs,omitempty"`
	MacServerLanOnly          *bool                `json:"mac_server_lan_only,omitempty"`
	NeighborDiscoveryLanOnly  *bool                `json:"neighbor_discovery_lan_only,omitempty"`
	EnableMgmtBruteForceGuard *bool                `json:"enable_mgmt_brute_force_guard,omitempty"`
	MgmtGuardMaxAttempts      int                  `json:"mgmt_guard_max_attempts,omitempty"`
	MgmtGuardWindow           string               `json:"mgmt_guard_window,omitempty"`
	MgmtGuardBanDuration      string               `json:"mgmt_guard_ban_duration,omitempty"`
	MgmtWhitelist             string               `json:"mgmt_whitelist,omitempty"`
	EnableMgmtModeSwitch      bool                 `json:"enable_mgmt_mode_switch,omitempty"`
	MgmtDefaultMode           string               `json:"mgmt_default_mode,omitempty"`
	ExtraServices             []ExtraServiceConfig `json:"extra_services,omitempty"`

	// 高级 · SSH 公钥与 SSH 参数
	EnableSSHConfig         bool   `json:"enable_ssh_config,omitempty"`
	SSHStrongCrypto         *bool  `json:"ssh_strong_crypto,omitempty"`
	SSHPublicKey            string `json:"ssh_public_key,omitempty"`
	SSHKeyComment           string `json:"ssh_key_comment,omitempty"`
	SSHHostKeyType          string `json:"ssh_host_key_type,omitempty"`
	SSHKnownHostsValidation *bool  `json:"ssh_known_hosts_validation,omitempty"`

	// 高级 · IPv4 基础防火墙 & IP Cloud DDNS
	EnableFirewall *bool `json:"enable_firewall,omitempty"`
	EnableDDNS     *bool `json:"enable_ddns,omitempty"`
	EnableUPnPDrop *bool `json:"enable_upnp_drop,omitempty"`

	// 高级 · UPnP 开关与白名单
	EnableUPnP          bool   `json:"enable_upnp,omitempty"`
	UPnPAllowDisableExt *bool  `json:"upnp_allow_disable_ext,omitempty"`
	UPnPWhitelist       string `json:"upnp_whitelist,omitempty"`

	// 高级 · 日志降噪与连接跟踪超时
	EnableLogFilter       *bool  `json:"enable_log_filter,omitempty"`
	LogFilterTopics       string `json:"log_filter_topics,omitempty"`
	EnableConntrackTuning *bool  `json:"enable_conntrack_tuning,omitempty"`
	ConntrackUDPTimeout   string `json:"conntrack_udp_timeout,omitempty"`

	// 高级 · FastTrack 硬件/转发加速
	EnableFastTrack *bool `json:"enable_fasttrack,omitempty"`

	// 高级 · IPv6 (DHCPv6 PD + SLAAC + IPv6 基础防火墙)
	EnableIPv6         bool   `json:"enable_ipv6,omitempty"`
	IPv6PoolName       string `json:"ipv6_pool_name,omitempty"`
	IPv6PrefixLength   int    `json:"ipv6_prefix_length,omitempty"`
	IPv6Interface      string `json:"ipv6_interface,omitempty"`
	IPv6NDMTU          int    `json:"ipv6_nd_mtu,omitempty"`
	IPv6NDAdvertiseDNS *bool  `json:"ipv6_nd_advertise_dns,omitempty"`
	IPv6EnableFirewall *bool  `json:"ipv6_enable_firewall,omitempty"`
	IPv6DropNonLAN     *bool  `json:"ipv6_drop_non_lan,omitempty"`

	// 高级 · Email 通知
	EnableEmail   *bool  `json:"enable_email,omitempty"`
	EmailHost     string `json:"email_host"`
	EmailPort     string `json:"email_port,omitempty"`
	EmailTLS      string `json:"email_tls,omitempty"`
	EmailUser     string `json:"email_user"`
	EmailFrom     string `json:"email_from,omitempty"`
	EmailPassword string `json:"email_password"`

	// 高级 · 自动备份 (Backup + Scheduler)
	EnableBackup     bool   `json:"enable_backup,omitempty"`
	BackupEmailTo    string `json:"backup_email_to,omitempty"`
	BackupPrefix     string `json:"backup_prefix,omitempty"`
	BackupInterval   string `json:"backup_interval,omitempty"`
	BackupEncrypt    bool   `json:"backup_encrypt,omitempty"`
	BackupPassword   string `json:"backup_password,omitempty"`
	BackupIncludeRSC *bool  `json:"backup_include_rsc,omitempty"`

	// 高级 · Cloudflare DDNS (A/AAAA 双栈 + 兜底校准)
	EnableCFDDNS       bool   `json:"enable_cf_ddns,omitempty"`
	CFDDNSZoneID       string `json:"cf_ddns_zone_id,omitempty"`
	CFDDNSToken        string `json:"cf_ddns_token,omitempty"`
	CFDDNSDomain       string `json:"cf_ddns_domain,omitempty"`
	CFDDNSRecordV4     *bool  `json:"cf_ddns_record_v4,omitempty"`
	CFDDNSRecordV6     *bool  `json:"cf_ddns_record_v6,omitempty"`
	CFDDNSMailTo       string `json:"cf_ddns_email_to,omitempty"`
	CFDDNSTitle        string `json:"cf_ddns_title,omitempty"`
	CFDDNSTTL          int    `json:"cf_ddns_ttl,omitempty"`
	CFDDNSProxied      bool   `json:"cf_ddns_proxied,omitempty"`
	CFDDNSV4Interface  string `json:"cf_ddns_v4_interface,omitempty"`
	CFDDNSV6Interface  string `json:"cf_ddns_v6_interface,omitempty"`
	CFDDNSV4CacheList  string `json:"cf_ddns_v4_cache_list,omitempty"`
	CFDDNSV6CacheList  string `json:"cf_ddns_v6_cache_list,omitempty"`
	CFDDNSSyncPubIP    *bool  `json:"cf_ddns_sync_pub_ip,omitempty"`
	CFDDNSV4PubList    string `json:"cf_ddns_v4_pub_list,omitempty"`
	CFDDNSFastInterval string `json:"cf_ddns_fast_interval,omitempty"`
	CFDDNSSyncInterval string `json:"cf_ddns_sync_interval,omitempty"`
	CFDDNSPPPOnUp      *bool  `json:"cf_ddns_ppp_on_up,omitempty"`

	// 高级 · 跨网段旁路路由 (Option 121 + 静态路由 + Raw Notrack) 与自定义静态路由
	EnableLanRoutes    bool                `json:"enable_lan_routes,omitempty"`
	LanRouteOptionName string              `json:"lan_route_option_name,omitempty"`
	LanRoutes          []LanRouteConfig    `json:"lan_routes,omitempty"`
	StaticRoutes       []StaticRouteConfig `json:"static_routes,omitempty"`
}

// SetupSnippetOptions controls standalone RouterOS command snippet generation for a single module.
type SetupSnippetOptions struct {
	Module          string `json:"module"`
	CleanupExisting bool   `json:"cleanup_existing,omitempty"`
	PlaceBeforeZero bool   `json:"place_before_zero,omitempty"`
	IncludeIPv6FT   bool   `json:"include_ipv6_ft,omitempty"`
	IncludeBridge   bool   `json:"include_bridge,omitempty"`
}

// SetupSnippetResult returns a paste-ready RouterOS command snippet for one module.
type SetupSnippetResult struct {
	Module   string       `json:"module"`
	Title    string       `json:"title"`
	Script   string       `json:"script"`
	Warnings []string     `json:"warnings,omitempty"`
	Network  *NetworkCalc `json:"network,omitempty"`
}

// NetworkCalc holds IPv4 CIDR calculations matching ipcalc + ros-setup.sh.
type NetworkCalc struct {
	Subnet        string `json:"subnet"`
	HostMin       string `json:"host_min"`
	HostMax       string `json:"host_max"`
	NetmaskPrefix int    `json:"netmask_prefix"`
	AdminIP       string `json:"admin_ip"`
	Gateway       string `json:"gateway"`
	DHCPNetwork   string `json:"dhcp_network"`
	DHCPRange     string `json:"dhcp_range"`
}

// ParsedConfig holds both port-mapping and ros-setup values parsed from one config file.
type ParsedConfig struct {
	PortMapping PortMappingConfig
	Setup       SetupConfig
	Raw         string
}

// Overview represents the current RouterOS config state for the Web UI.
type Overview struct {
	DefaultConfigPath string            `json:"default_config_path"`
	ConfigPath        string            `json:"config_path"`
	DisplayPath       string            `json:"display_path"`
	ConfigExists      bool              `json:"config_exists"`
	ParseError        string            `json:"parse_error,omitempty"`
	PortMapping       PortMappingConfig `json:"port_mapping"`
	Setup             SetupConfig       `json:"setup"`
	PortMappingScript string            `json:"port_mapping_script,omitempty"`
	ScriptError       string            `json:"script_error,omitempty"`
	RawConfig         string            `json:"raw_config"`
	ConfigTemplate    string            `json:"config_template"`
}

// PortMappingResult returns the generated RouterOS NAT rules script.
type PortMappingResult struct {
	ConfigPath  string `json:"config_path,omitempty"`
	DisplayPath string `json:"display_path,omitempty"`
	RuleCount   int    `json:"rule_count"`
	Script      string `json:"script"`
}

// SetupResult returns the calculated network details and generated setup script.
type SetupResult struct {
	ConfigPath     string      `json:"config_path,omitempty"`
	DisplayPath    string      `json:"display_path,omitempty"`
	ScriptFilename string      `json:"script_filename,omitempty"`
	Network        NetworkCalc `json:"network"`
	Script         string      `json:"script"`
	Warnings       []string    `json:"warnings,omitempty"`
}

// SetupProfile stores a named RouterOS configuration preset on disk (setup + port mapping).
// When Encrypted is true, Setup and PortMapping are omitted on disk and both are
// encrypted in Ciphertext using AES-256-GCM + PBKDF2-HMAC-SHA256.
type SetupProfile struct {
	Name             string            `json:"name"`
	UpdatedAt        string            `json:"updated_at"`
	IncludeSecrets   bool              `json:"include_secrets"`
	Encrypted        bool              `json:"encrypted,omitempty"`
	Cipher           string            `json:"cipher,omitempty"`
	KDFSalt          string            `json:"kdf_salt,omitempty"`
	KDFIters         int               `json:"kdf_iters,omitempty"`
	Nonce            string            `json:"nonce,omitempty"`
	Ciphertext       string            `json:"ciphertext,omitempty"`
	SubnetHint       string            `json:"subnet_hint,omitempty"`
	PortMappingCount int               `json:"port_mapping_count,omitempty"`
	Setup            SetupConfig       `json:"setup,omitzero"`
	PortMapping      PortMappingConfig `json:"port_mapping,omitzero"`
}

// SaveSetupProfileRequest saves or overwrites a named RouterOS profile.
// Providing a non-empty Password encrypts the full config without redacting secrets;
// leaving Password empty always redacts secrets before writing to disk.
type SaveSetupProfileRequest struct {
	Name        string            `json:"name"`
	Password    string            `json:"password,omitempty"`
	Setup       SetupConfig       `json:"setup"`
	PortMapping PortMappingConfig `json:"port_mapping,omitempty"`
}

// UnlockSetupProfileRequest decrypts and returns a saved encrypted profile.
type UnlockSetupProfileRequest struct {
	Name     string `json:"name"`
	Password string `json:"password"`
}

// RenameSetupProfileRequest renames a saved profile. Password is only needed for
// encrypted profiles, whose ciphertext is bound to the profile name.
type RenameSetupProfileRequest struct {
	Name     string `json:"name"`
	NewName  string `json:"new_name"`
	Password string `json:"password,omitempty"`
}

// ProfileListResult returns saved ros-setup profiles along with active work directory metadata.
type ProfileListResult struct {
	Profiles            []SetupProfile `json:"profiles"`
	WorkDir             string         `json:"work_dir"`
	ConfiguredWorkDir   string         `json:"configured_work_dir,omitempty"`
	DisplayWorkDir      string         `json:"display_work_dir"`
	DefaultWorkDir      string         `json:"default_work_dir"`
	ProfilesFile        string         `json:"profiles_file"`
	DisplayProfilesFile string         `json:"display_profiles_file"`
	IsCustomWorkDir     bool           `json:"is_custom_work_dir"`
}

// SetProfileWorkDirRequest updates the local ros-setup work directory setting.
type SetProfileWorkDirRequest struct {
	WorkDir         string `json:"work_dir"`
	MigrateExisting bool   `json:"migrate_existing,omitempty"`
}

// SaveSetupConfigRequest writes ros-setup key=value directives back to a .conf file.
type SaveSetupConfigRequest struct {
	ConfigPath     string      `json:"config_path,omitempty"`
	Setup          SetupConfig `json:"setup"`
	RedactSecrets  bool        `json:"redact_secrets"`
	DryRun         bool        `json:"dry_run"`
}

// SaveConfigRequest writes updated config settings or raw config text back to disk.
type SaveConfigRequest struct {
	ConfigPath  string            `json:"config_path,omitempty"`
	PortMapping PortMappingConfig `json:"port_mapping"`
	RawContent  string            `json:"raw_content,omitempty"`
	UseRaw      bool              `json:"use_raw,omitempty"`
	DryRun      bool              `json:"dry_run"`
}

// EditResult mirrors gitcfg/sshcfg dry-run & backup response format.
type EditResult struct {
	DryRun   bool                `json:"dry_run"`
	HasDiff  bool                `json:"has_diff"`
	Changes  []safefs.FileChange `json:"changes"`
	BackupID string              `json:"backup_id,omitempty"`
}
