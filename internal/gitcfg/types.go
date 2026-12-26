// Package gitcfg inspects and edits local Git configuration, includeIf profiles, SSH signing, and allowed_signers.
package gitcfg

import "git-ssh-studio/internal/safefs"

// Overview captures the full read-only snapshot of Git configuration on the machine.
type Overview struct {
	GlobalUser        UserIdentity       `json:"global_user"`
	CoreSettings      CoreSettings       `json:"core_settings"`
	Signing           SigningStatus      `json:"signing"`
	GlobalConfig      ConfigFileSnapshot `json:"global_config"`
	IncludeRules      []IncludeRule      `json:"include_rules"`
	IncludeIfRules    []IncludeIfRule    `json:"include_if_rules"`
	AllowedSigners    []AllowedSigner    `json:"allowed_signers"`
	CredentialHelpers []CredentialHelper `json:"credential_helpers"`
	LocalPubKeys      []PubKeyCandidate  `json:"local_pub_keys"`
	OnePasswordKeys   []PubKeyCandidate  `json:"one_password_keys"`
}

// ConfigEntry represents a single active key-value entry in a Git config file.
type ConfigEntry struct {
	Section    string `json:"section"`
	Subsection string `json:"subsection,omitempty"`
	Key        string `json:"key"`
	Value      string `json:"value"`
}

// ConfigFileSnapshot captures the full parsed entries of a single Git config file.
type ConfigFileSnapshot struct {
	Path        string        `json:"path"`
	DisplayPath string        `json:"display_path"`
	Exists      bool          `json:"exists"`
	Entries     []ConfigEntry `json:"entries"`
}

// IncludeRule describes an unconditional [include] path entry and its loaded config snapshot.
type IncludeRule struct {
	RawPath   string             `json:"raw_path"`
	Path      string             `json:"path"`
	Exists    bool               `json:"exists"`
	AfterMain bool               `json:"after_main,omitempty"`
	Config    ConfigFileSnapshot `json:"config"`
}

// UserIdentity represents a Git name/email/signingKey tuple.
type UserIdentity struct {
	Name       string `json:"name"`
	Email      string `json:"email"`
	SigningKey string `json:"signing_key"`
}

// CoreSettings captures commonly managed global Git defaults.
type CoreSettings struct {
	Editor     string `json:"editor"`
	PullRebase string `json:"pull_rebase"`
	PushDefault string `json:"push_default"`
	ExcludesFile string `json:"excludes_file"`
}

// SigningStatus describes commit/tag signing configuration and runtime readiness.
type SigningStatus struct {
	Mode                 string `json:"mode"` // "1password", "local", "gpg", "disabled", "custom"
	CommitGpgSign        bool   `json:"commit_gpg_sign"`
	TagGpgSign           bool   `json:"tag_gpg_sign"`
	GpgFormat            string `json:"gpg_format"`
	SSHProgram           string `json:"ssh_program"`
	GPGProgram           string `json:"gpg_program,omitempty"`
	SigningKey           string `json:"signing_key"`
	AllowedSignersFile   string `json:"allowed_signers_file"`
	OnePasswordBinReady  bool   `json:"one_password_bin_ready"`
	OnePasswordSockReady bool   `json:"one_password_sock_ready"`
	LocalKeyReady        bool   `json:"local_key_ready"`
	CommentedOnePassKey  string `json:"commented_one_pass_key,omitempty"`
}

// IncludeIfRule describes an [includeIf "..."] entry and the target profile file it loads.
type IncludeIfRule struct {
	Condition  string             `json:"condition"`
	RawPath    string             `json:"raw_path"`
	Path       string             `json:"path"`
	SourceFile string             `json:"source_file,omitempty"`
	Exists     bool               `json:"exists"`
	Identity   UserIdentity       `json:"identity"`
	Config     ConfigFileSnapshot `json:"config"`
}

// AllowedSigner represents one principal-to-key mapping in allowed_signers.
type AllowedSigner struct {
	Principal string `json:"principal"`
	KeyType   string `json:"key_type"`
	PublicKey string `json:"public_key"`
	Comment   string `json:"comment,omitempty"`
}

// CredentialHelper describes one credential.helper entry and which config file defines it.
type CredentialHelper struct {
	Origin string `json:"origin"`
	Scope  string `json:"scope"` // "system", "global", "local"
	Helper string `json:"helper"`
}

// PubKeyCandidate represents a public key discovered from disk or 1Password agent.
type PubKeyCandidate struct {
	Source        string `json:"source"`
	Value         string `json:"value"`
	Comment       string `json:"comment,omitempty"`
	FilePath      string `json:"file_path,omitempty"`
	PublicKeyLine string `json:"public_key_line,omitempty"`
}

// SimulateResult reports which Git identity and signing settings resolve for a path or remote URL.
type SimulateResult struct {
	Input       string            `json:"input"`
	Mode        string            `json:"mode"` // "repo" or "remote_url"
	RemoteURL   string            `json:"remote_url,omitempty"`
	Effective   UserIdentity      `json:"effective"`
	CommitSign  bool              `json:"commit_sign"`
	SSHProgram  string            `json:"ssh_program"`
	Sources     map[string]string `json:"sources"`
	// InRepo is false for a plain directory, where gitdir: and hasconfig: conditions never match.
	InRepo bool `json:"in_repo"`
}

// EditPreviewResponse returns proposed unified diffs or applied backup info.
type EditPreviewResponse struct {
	DryRun   bool                  `json:"dry_run"`
	HasDiff  bool                  `json:"has_diff"`
	Changes  []safefs.FileChange   `json:"changes"`
	BackupID string                `json:"backup_id,omitempty"`
}
