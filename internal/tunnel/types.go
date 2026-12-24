// Package tunnel manages background SSH tunnels compatible with bin/sshTunnel metadata.
package tunnel

// TunnelInfo describes a configured or running background SSH tunnel.
type TunnelInfo struct {
	Name                  string `json:"name"`
	Status                string `json:"status"` // "running", "stopped" (by the user) or "stale" (dropped)
	Mode                  string `json:"mode"`   // "local" or "remote"
	SSHHost               string `json:"ssh_dest"`
	SSHPort               string `json:"ssh_port,omitempty"`
	Listen                string `json:"listen"`
	Target                string `json:"target"`
	Flow                  string `json:"flow"`
	LogFile               string `json:"log_file"`
	LogExists             bool   `json:"log_exists"`
	IdentityFile          string `json:"identity_file,omitempty"`
	JumpHost              string `json:"jump_host,omitempty"`
	StrictHostKeyChecking string `json:"strict_host_key_checking,omitempty"`
	ServerAliveInterval   string `json:"server_alive_interval,omitempty"`
	ServerAliveCountMax   string `json:"server_alive_count_max,omitempty"`
	Verbose               bool   `json:"verbose"`
	StartedAt             string `json:"started_at,omitempty"`
	CommandPreview        string `json:"command_preview"`
}

// StartRequest defines parameters to create or preview a background SSH tunnel.
type StartRequest struct {
	// OriginalName is the saved tunnel this request replaces; empty when adding a new one.
	OriginalName          string `json:"original_name,omitempty"`
	Name                  string `json:"name"`
	Mode                  string `json:"mode"` // "local" or "remote"
	SSHHost               string `json:"ssh_dest"`
	SSHPort               string `json:"ssh_port,omitempty"`
	Listen                string `json:"listen,omitempty"`
	Target                string `json:"target"`
	IdentityFile          string `json:"identity_file,omitempty"`
	JumpHost              string `json:"jump_host,omitempty"`
	StrictHostKeyChecking string `json:"strict_host_key_checking,omitempty"`
	ServerAliveInterval   int    `json:"server_alive_interval,omitempty"`
	ServerAliveCountMax   int    `json:"server_alive_count_max,omitempty"`
	Verbose               bool   `json:"verbose"`
	DryRun                bool   `json:"dry_run"`
}
