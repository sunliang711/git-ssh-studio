// Package sshcfg parses, edits, resolves, and probes layered SSH configuration files.
package sshcfg

import (
	"ops-studio/internal/paths"
	"ops-studio/internal/safefs"
)

// Overview captures all SSH config layers, hosts, keys, and unlinked files.
type Overview struct {
	WrapperPath       string                  `json:"wrapper_path"`
	DefaultLocalFile  string                  `json:"default_local_file"`
	Includes          []paths.SSHIncludeEntry `json:"includes"`
	Hosts             []HostEntry             `json:"hosts"`
	OrphanFiles       []OrphanFile            `json:"orphan_files"`
	OnePasswordAgent  AgentStatus             `json:"one_password_agent"`
	PublicKeys        []string                `json:"public_keys"`
}

// HostOption represents one directive inside a Host or Match block.
type HostOption struct {
	Key   string `json:"key"`
	Value string `json:"value"`
}

// HostEntry describes a single Host or Match block and its owning layer.
type HostEntry struct {
	Kind         string       `json:"kind"` // "host" or "match"
	Header       string       `json:"header"`
	Aliases      []string     `json:"aliases"`
	PrimaryAlias string       `json:"primary_alias"`
	File         string       `json:"file"`
	DisplayFile  string       `json:"display_file"`
	Layer        string       `json:"layer"` // "local" or "shared"
	Tracked      bool         `json:"tracked"`
	Group        string       `json:"group,omitempty"`
	HostName     string       `json:"host_name,omitempty"`
	User         string       `json:"user,omitempty"`
	Port         string       `json:"port,omitempty"`
	ForwardAgent string       `json:"forward_agent,omitempty"`
	IdentityFile string       `json:"identity_file,omitempty"`
	IdentityAgent string      `json:"identity_agent,omitempty"`
	ProxyJump    string       `json:"proxy_jump,omitempty"`
	Options      []HostOption `json:"options"`
	OverriddenBy string       `json:"overridden_by,omitempty"`
	Index        int          `json:"index"` // position among the blocks of File
	ReadOnly     bool         `json:"read_only"`
	Note         string       `json:"note,omitempty"` // comments right above the block
}

// OrphanFile flags an SSH config file present on disk that is not currently included.
type OrphanFile struct {
	Path        string `json:"path"`
	DisplayPath string `json:"display_path"`
	Kind        string `json:"kind"` // "legacy_local" or "orbstack"
	Summary     string `json:"summary"`
	Preview     string `json:"preview"`
}

// AgentStatus reports local SSH agent and 1Password socket availability.
type AgentStatus struct {
	OnePasswordSock string `json:"one_password_sock"`
	OnePasswordUp   bool   `json:"one_password_up"`
	ActiveInConfig  bool   `json:"active_in_config"`
	SSHAuthSock     string `json:"ssh_auth_sock,omitempty"`
}

// ResolveResult represents the effective OpenSSH configuration computed by `ssh -G`.
type ResolveResult struct {
	Alias               string            `json:"alias"`
	HostName            string            `json:"hostname"`
	User                string            `json:"user"`
	Port                string            `json:"port"`
	IdentityFile        []string          `json:"identity_file"`
	IdentityAgent       string            `json:"identity_agent"`
	ForwardAgent        string            `json:"forward_agent"`
	ProxyJump           string            `json:"proxy_jump"`
	ServerAliveInterval string            `json:"server_alive_interval"`
	Effective           map[string]string `json:"effective"`
}

// ProbeResult reports TCP reachability and non-interactive SSH handshake status.
type ProbeResult struct {
	Alias             string `json:"alias"`
	ResolvedTo        string `json:"resolved_to"`
	TCPReachable      bool   `json:"tcp_reachable"`
	TCPMillis         int64  `json:"tcp_millis"`
	SSHAuthOK         bool   `json:"ssh_auth_ok"`
	Unsupported       bool   `json:"unsupported,omitempty"`
	RemoteOS          string `json:"remote_os,omitempty"`
	KnownHostOK       bool   `json:"known_host_ok"`
	KnownHostConflict bool   `json:"known_host_conflict"`
	KnownHostTarget   string `json:"known_host_target,omitempty"`
	KnownHostFile     string `json:"known_host_file,omitempty"`
	KnownHostLine     int    `json:"known_host_line,omitempty"`
	OffendingKeyType  string `json:"offending_key_type,omitempty"`
	RemoteFingerprint string `json:"remote_fingerprint,omitempty"`
	Message           string `json:"message"`
}

// KnownHostConflict describes a known_hosts fingerprint mismatch found for configured SSH hosts.
type KnownHostConflict struct {
	Target            string   `json:"target"`
	Host              string   `json:"host"`
	Port              string   `json:"port"`
	Aliases           []string `json:"aliases"`
	KnownHostFile     string   `json:"known_host_file"`
	DisplayFile       string   `json:"display_file"`
	Line              int      `json:"line,omitempty"`
	KeyType           string   `json:"key_type,omitempty"`
	RemoteFingerprint string   `json:"remote_fingerprint,omitempty"`
	Detail            string   `json:"detail"`
}

// KnownHostScanResult summarizes a concurrent known_hosts conflict scan across configured hosts.
type KnownHostScanResult struct {
	ScannedHosts       int                 `json:"scanned_hosts"`
	CheckedTargets     int                 `json:"checked_targets"`
	Unreachable        int                 `json:"unreachable"`
	Skipped            int                 `json:"skipped"`
	UnreachableAliases []string            `json:"unreachable_aliases,omitempty"`
	Conflicts          []KnownHostConflict `json:"conflicts"`
	DurationMs         int64               `json:"duration_ms"`
}

// HostKeyInspectResult describes a remote SSH host key and fingerprint retrieved for confirmation.
type HostKeyInspectResult struct {
	Alias               string `json:"alias"`
	Target              string `json:"target"`
	Host                string `json:"host"`
	Port                string `json:"port"`
	KnownHostFile       string `json:"known_host_file"`
	DisplayFile         string `json:"display_file"`
	KeyType             string `json:"key_type"`
	Bits                int    `json:"bits,omitempty"`
	Fingerprint         string `json:"fingerprint"`
	PublicKey           string `json:"public_key"`
	HasExisting         bool   `json:"has_existing"`
	ExistingMatch       bool   `json:"existing_match"`
	ExistingLine        int    `json:"existing_line,omitempty"`
	ExistingKeyType     string `json:"existing_key_type,omitempty"`
	ExistingFingerprint string `json:"existing_fingerprint,omitempty"`
}

// TrustKnownHostRequest confirms trusting an inspected host key into known_hosts.
type TrustKnownHostRequest struct {
	Alias               string `json:"alias"`
	ExpectedFingerprint string `json:"expected_fingerprint"`
	Replace             bool   `json:"replace,omitempty"`
}

// TrustKnownHostResult reports the result of writing a confirmed host key to known_hosts.
type TrustKnownHostResult struct {
	Alias         string `json:"alias"`
	Target        string `json:"target"`
	KnownHostFile string `json:"known_host_file"`
	DisplayFile   string `json:"display_file"`
	Fingerprint   string `json:"fingerprint"`
	Replaced      bool   `json:"replaced"`
}


// EditResult contains diff preview or applied backup metadata.
type EditResult struct {
	DryRun   bool                `json:"dry_run"`
	HasDiff  bool                `json:"has_diff"`
	Changes  []safefs.FileChange `json:"changes"`
	BackupID string              `json:"backup_id,omitempty"`
	// Note tells about a side effect outside the changed files.
	Note string `json:"note,omitempty"`
	// Renamed is set when an edit took names away from a host.
	Renamed *HostRename `json:"-"`
}

// HostRename lists names that no longer lead anywhere, and the name that now reaches the same host.
type HostRename struct {
	From []string
	To   string
}
