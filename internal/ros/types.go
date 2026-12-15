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

// SetupConfig holds parameters for RouterOS initial setup script generation.
type SetupConfig struct {
	Subnet            string `json:"subnet"`
	DNSServer         string `json:"dns_server"`
	SSHPort           string `json:"ssh_port"`
	WWWPort           string `json:"www_port"`
	WinboxPort        string `json:"winbox_port"`
	AdminUser         string `json:"admin_user"`
	AdminUserPassword string `json:"admin_user_password"`
	PPPoEUser         string `json:"pppoe_user"`
	PPPoEPassword     string `json:"pppoe_password"`
	EmailHost         string `json:"email_host"`
	EmailUser         string `json:"email_user"`
	EmailPassword     string `json:"email_password"`
	BrName            string `json:"br_name"`
	PoolName          string `json:"pool_name"`
	PPPoEName         string `json:"pppoe_name"`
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

// SetupResult returns the calculated network details and generated setup.rsc script.
type SetupResult struct {
	ConfigPath  string      `json:"config_path,omitempty"`
	DisplayPath string      `json:"display_path,omitempty"`
	Network     NetworkCalc `json:"network"`
	Script      string      `json:"script"`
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
