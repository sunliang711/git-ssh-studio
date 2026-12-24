package gitcfg

import (
	"errors"
	"strings"
)

// BatchRequest carries every pending change of the Git page so they are previewed and saved together.
type BatchRequest struct {
	Summary          string                 `json:"summary,omitempty"`
	DeleteIncludeIfs []string               `json:"delete_include_ifs,omitempty"`
	IncludeIfs       []IncludeIfRequest     `json:"include_ifs,omitempty"`
	Configs          []UpdateConfigRequest  `json:"configs,omitempty"`
	Signing          []SwitchSigningRequest `json:"signing,omitempty"`
	AllowedSigners   *AllowedSignersRequest `json:"allowed_signers,omitempty"`
	DryRun           bool                   `json:"dry_run"`
}

// ApplyBatch applies all requested edits as a single preview or a single all-or-nothing write with one backup.
func (e *Editor) ApplyBatch(req BatchRequest) (*EditPreviewResponse, error) {
	if len(req.DeleteIncludeIfs)+len(req.IncludeIfs)+len(req.Configs)+len(req.Signing) == 0 && req.AllowedSigners == nil {
		return nil, errors.New("没有需要保存的改动")
	}
	w := e.newWorkset()

	for _, cond := range req.DeleteIncludeIfs {
		if err := w.deleteIncludeIf(cond); err != nil {
			return nil, err
		}
	}
	for _, inc := range req.IncludeIfs {
		if err := w.upsertIncludeIf(inc); err != nil {
			return nil, err
		}
	}
	for _, cfg := range req.Configs {
		if err := w.updateConfig(cfg); err != nil {
			return nil, err
		}
	}
	for _, sig := range req.Signing {
		// A hand-edited signer list saved in the same batch wins over the automatic sync.
		if req.AllowedSigners != nil {
			sig.SyncAllowedSigners = false
		}
		if err := w.switchSigning(sig, req.newEmails()); err != nil {
			return nil, err
		}
	}
	if req.AllowedSigners != nil {
		if err := w.updateAllowedSigners(*req.AllowedSigners); err != nil {
			return nil, err
		}
	}

	summary := strings.TrimSpace(req.Summary)
	if summary == "" {
		summary = "更新 Git 配置"
	}
	return w.commit(summary, req.DryRun)
}

// newEmails lists identities introduced by this batch; they are not on disk yet, so the
// allowed_signers sync would otherwise miss them.
func (req BatchRequest) newEmails() []string {
	var emails []string
	for _, inc := range req.IncludeIfs {
		emails = append(emails, inc.Email)
	}
	for _, cfg := range req.Configs {
		for _, op := range cfg.Ops {
			if op.Action == "set" && op.Subsection == "" &&
				strings.EqualFold(op.Section, "user") && strings.EqualFold(op.Key, "email") {
				emails = append(emails, op.Value)
			}
		}
	}
	return emails
}
