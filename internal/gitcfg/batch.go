package gitcfg

import (
	"errors"
	"strings"
)

// IncludeOrderRequest rewrites [include] directives in ~/.gitconfig in explicit priority order.
type IncludeOrderRequest struct {
	BeforeMain []string `json:"before_main"`
	AfterMain  []string `json:"after_main"`
}

// DeleteIncludeIfRequest deletes an [includeIf] section from a specific config file.
type DeleteIncludeIfRequest struct {
	Condition  string `json:"condition"`
	SourceFile string `json:"source_file,omitempty"`
}

// BatchRequest carries every pending change of the Git page so they are previewed and saved together.
type BatchRequest struct {
	Summary              string                   `json:"summary,omitempty"`
	AllowExternalPaths   bool                     `json:"allow_external_paths,omitempty"`
	IncludeOrder         *IncludeOrderRequest     `json:"include_order,omitempty"`
	DeleteIncludeIfs     []string                 `json:"delete_include_ifs,omitempty"`
	DeleteIncludeIfRules []DeleteIncludeIfRequest `json:"delete_include_if_rules,omitempty"`
	IncludeIfs           []IncludeIfRequest       `json:"include_ifs,omitempty"`
	Configs              []UpdateConfigRequest    `json:"configs,omitempty"`
	Signing              []SwitchSigningRequest   `json:"signing,omitempty"`
	AllowedSigners       *AllowedSignersRequest   `json:"allowed_signers,omitempty"`
	DryRun               bool                     `json:"dry_run"`
}

// ApplyBatch applies all requested edits as a single preview or a single all-or-nothing write with one backup.
func (e *Editor) ApplyBatch(req BatchRequest) (*EditPreviewResponse, error) {
	if len(req.DeleteIncludeIfs)+len(req.DeleteIncludeIfRules)+len(req.IncludeIfs)+len(req.Configs)+len(req.Signing) == 0 &&
		req.AllowedSigners == nil && req.IncludeOrder == nil {
		return nil, errors.New("没有需要保存的改动")
	}
	w := e.newWorkset()
	w.allowExternal = req.AllowExternalPaths

	for _, cond := range req.DeleteIncludeIfs {
		if err := w.deleteIncludeIfFrom("", cond); err != nil {
			return nil, err
		}
	}
	for _, del := range req.DeleteIncludeIfRules {
		if err := w.deleteIncludeIfFrom(del.SourceFile, del.Condition); err != nil {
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
	if req.IncludeOrder != nil {
		if err := w.applyIncludeOrder(*req.IncludeOrder); err != nil {
			return nil, err
		}
	}

	summary := strings.TrimSpace(req.Summary)
	if summary == "" {
		summary = "更新 Git 配置"
	}
	return w.commit(summary, req.DryRun)
}

func (w *workset) applyIncludeOrder(order IncludeOrderRequest) error {
	e := w.editor
	seen := make(map[string]bool)
	prepareList := func(raws []string) ([]string, error) {
		out := make([]string, 0, len(raws))
		for _, raw := range raws {
			raw = strings.TrimSpace(raw)
			if raw == "" {
				continue
			}
			f, resolved, err := w.openGitConfig(raw)
			if err != nil {
				return nil, err
			}
			if resolved == e.Paths.GitConfig {
				return nil, errors.New("不能把主配置文件 ~/.gitconfig 作为引入文件")
			}
			if seen[resolved] {
				continue
			}
			seen[resolved] = true
			if !fileExists(resolved) && strings.TrimSpace(f.content) == "" {
				f.content = "# Git config\n"
			}
			out = append(out, e.Paths.CollapseHome(resolved))
		}
		return out, nil
	}

	before, err := prepareList(order.BeforeMain)
	if err != nil {
		return err
	}
	after, err := prepareList(order.AfterMain)
	if err != nil {
		return err
	}

	mainCfg, _, err := w.openGitConfig("")
	if err != nil {
		return err
	}
	mainCfg.content = rewriteIncludesInOrder(mainCfg.content, before, after)
	return nil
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
