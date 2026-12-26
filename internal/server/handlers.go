package server

import (
	"context"
	"errors"
	"net/http"
	"time"

	"git-ssh-studio/internal/gitcfg"
	"git-ssh-studio/internal/ros"
	"git-ssh-studio/internal/sshcfg"
	"git-ssh-studio/internal/tunnel"
)

func (a *App) handleDoctor(w http.ResponseWriter, r *http.Request) {
	rep, err := a.Doctor.Run()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"report": rep,
		"paths":  a.Paths,
	})
}

func (a *App) handleListBackups(w http.ResponseWriter, r *http.Request) {
	list, err := a.SafeFS.ListBackups()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"backups": list})
}

func (a *App) handleRestoreBackup(w http.ResponseWriter, r *http.Request) {
	var req struct {
		DryRun bool `json:"dry_run"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	backup, changes, err := a.SafeFS.RestoreChanges(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	hasDiff := false
	for _, c := range changes {
		hasDiff = hasDiff || c.Diff != "" || c.Remove
	}
	res := map[string]any{"dry_run": req.DryRun, "has_diff": hasDiff, "changes": changes}
	if !req.DryRun {
		summary := "恢复到 " + backup.CreatedAt.Local().Format("2006-01-02 15:04") + " 修改之前的内容"
		rec, err := a.SafeFS.ApplyChanges(summary, changes, nil)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		if rec != nil {
			res["backup_id"] = rec.ID
		}
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *App) handleGitOverview(w http.ResponseWriter, r *http.Request) {
	ov, err := a.GitReader.Overview()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, ov)
}

func (a *App) handleGitInspectFile(w http.ResponseWriter, r *http.Request) {
	rawPath := r.URL.Query().Get("path")
	snap, err := a.GitReader.InspectConfigFile(rawPath)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, snap)
}

func (a *App) handleGitUpdateConfig(w http.ResponseWriter, r *http.Request) {
	var req gitcfg.UpdateConfigRequest
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := a.GitEditor.UpdateConfig(req)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *App) handleGitBatch(w http.ResponseWriter, r *http.Request) {
	var req gitcfg.BatchRequest
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := a.GitEditor.ApplyBatch(req)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *App) handleGitSimulate(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Input string `json:"input"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := a.GitReader.Simulate(req.Input)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *App) handleGitGlobal(w http.ResponseWriter, r *http.Request) {
	var req gitcfg.GlobalUpdateRequest
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := a.GitEditor.UpdateGlobal(req)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *App) handleGitSigning(w http.ResponseWriter, r *http.Request) {
	var req gitcfg.SwitchSigningRequest
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := a.GitEditor.SwitchSigning(req)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *App) handleGitUpsertIncludeIf(w http.ResponseWriter, r *http.Request) {
	var req gitcfg.IncludeIfRequest
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := a.GitEditor.UpsertIncludeIf(req)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *App) handleGitDeleteIncludeIf(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Condition string `json:"condition"`
		DryRun    bool   `json:"dry_run"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := a.GitEditor.DeleteIncludeIf(req.Condition, req.DryRun)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *App) handleGitAllowedSigners(w http.ResponseWriter, r *http.Request) {
	var req gitcfg.AllowedSignersRequest
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := a.GitEditor.UpdateAllowedSigners(req)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *App) handleGitCredentialHelpers(w http.ResponseWriter, r *http.Request) {
	var req gitcfg.CredentialHelpersRequest
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := a.GitEditor.SetCredentialHelpers(req)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *App) handleSSHOverview(w http.ResponseWriter, r *http.Request) {
	ov, err := a.SSHReader.Overview()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, ov)
}

func (a *App) handleSSHResolve(w http.ResponseWriter, r *http.Request) {
	alias := r.PathValue("alias")
	res, err := a.SSHReader.ResolveHost(alias)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *App) handleSSHProbe(w http.ResponseWriter, r *http.Request) {
	alias := r.PathValue("alias")
	res, err := a.SSHReader.ProbeHost(alias)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *App) handleSSHUpsertHost(w http.ResponseWriter, r *http.Request) {
	var req sshcfg.UpsertHostRequest
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := a.SSHEditor.UpsertHost(req)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *App) handleSSHDeleteHost(w http.ResponseWriter, r *http.Request) {
	var req sshcfg.DeleteHostRequest
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := a.SSHEditor.DeleteHost(req)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *App) handleSSHMoveHost(w http.ResponseWriter, r *http.Request) {
	var req sshcfg.MoveHostRequest
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := a.SSHEditor.MoveHost(req)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *App) handleSSHEnableOrbStack(w http.ResponseWriter, r *http.Request) {
	var req sshcfg.EnableOrbStackRequest
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := a.SSHEditor.EnableOrbStack(req)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *App) handleSSHMigrateLegacyLocal(w http.ResponseWriter, r *http.Request) {
	var req sshcfg.MigrateLegacyLocalRequest
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := a.SSHEditor.MigrateLegacyLocal(req)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *App) handleSSHScanKnownHosts(w http.ResponseWriter, r *http.Request) {
	res, err := a.SSHReader.ScanKnownHostConflicts()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *App) handleSSHCleanKnownHost(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Host string `json:"host"`
		Port string `json:"port"`
		File string `json:"file,omitempty"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	out, err := a.SSHEditor.CleanKnownHostInFile(req.Host, req.Port, req.File)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"output": out})
}

func (a *App) handleTunnelList(w http.ResponseWriter, r *http.Request) {
	list, err := a.Tunnel.List()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"tunnels": list})
}

func (a *App) handleTunnelStart(w http.ResponseWriter, r *http.Request) {
	var req tunnel.StartRequest
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	info, err := a.Tunnel.Start(req)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, info)
}

func (a *App) handleTunnelReconnect(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	info, err := a.Tunnel.Reconnect(name)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, info)
}

func (a *App) handleTunnelStop(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if err := a.Tunnel.Stop(name); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"stopped": name})
}

func (a *App) handleTunnelDelete(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if err := a.Tunnel.Delete(name); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"deleted": name})
}

func (a *App) handleTunnelLog(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	txt, err := a.Tunnel.ReadLogTail(name, 120)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"log": txt})
}

func (a *App) handleROSOverview(w http.ResponseWriter, r *http.Request) {
	cfgPath := r.URL.Query().Get("config")
	ov, err := a.ROS.Overview(cfgPath)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, ov)
}

func (a *App) handleROSPortMapping(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ConfigPath    string                `json:"config_path,omitempty"`
		FromFile      bool                  `json:"from_file,omitempty"`
		IncludeHeader *bool                 `json:"include_header,omitempty"`
		PortMapping   ros.PortMappingConfig `json:"port_mapping"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	includeHeader := true
	if req.IncludeHeader != nil {
		includeHeader = *req.IncludeHeader
	}
	var (
		res *ros.PortMappingResult
		err error
	)
	if req.FromFile {
		res, err = a.ROS.GeneratePortMappingFromFile(req.ConfigPath)
	} else {
		res, err = ros.GeneratePortMappingWithOptions(req.PortMapping, includeHeader)
	}
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *App) handleROSSetup(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ConfigPath string          `json:"config_path,omitempty"`
		UseConfig  bool            `json:"use_config,omitempty"`
		Setup      ros.SetupConfig `json:"setup"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	var (
		res *ros.SetupResult
		err error
	)
	if req.UseConfig {
		res, err = a.ROS.SetupFromConfig(req.ConfigPath, req.ConfigPath != "", req.Setup)
	} else {
		res, err = ros.GenerateSetup(req.Setup)
	}
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *App) handleROSSetupSnippet(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Setup   ros.SetupConfig         `json:"setup"`
		Options ros.SetupSnippetOptions `json:"options"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := ros.GenerateSetupSnippet(req.Setup, req.Options)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *App) handleROSSaveConfig(w http.ResponseWriter, r *http.Request) {
	var req ros.SaveConfigRequest
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := a.ROS.SaveConfig(req)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *App) handleROSSaveSetupConfig(w http.ResponseWriter, r *http.Request) {
	var req ros.SaveSetupConfigRequest
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := a.ROS.SaveSetupConfig(req)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *App) handleROSListProfiles(w http.ResponseWriter, r *http.Request) {
	state, err := a.ROS.ProfileState()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, state)
}

func (a *App) handleROSSaveProfile(w http.ResponseWriter, r *http.Request) {
	var req ros.SaveSetupProfileRequest
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if _, err := a.ROS.SaveProfile(req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	state, err := a.ROS.ProfileState()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, state)
}

func (a *App) handleROSSetProfileWorkDir(w http.ResponseWriter, r *http.Request) {
	var req ros.SetProfileWorkDirRequest
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	state, err := a.ROS.SetProfileWorkDir(req)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, state)
}

func writeROSProfileError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ros.ErrProfileNotFound):
		writeError(w, http.StatusNotFound, err.Error())
	case errors.Is(err, ros.ErrProfileExists):
		writeError(w, http.StatusConflict, err.Error())
	case errors.Is(err, ros.ErrProfilePasswordRequired), errors.Is(err, ros.ErrProfileDecryptFailed):
		writeError(w, http.StatusUnauthorized, err.Error())
	default:
		writeError(w, http.StatusBadRequest, err.Error())
	}
}

func (a *App) handleROSUnlockProfile(w http.ResponseWriter, r *http.Request) {
	var req ros.UnlockSetupProfileRequest
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	profile, err := a.ROS.UnlockProfile(req.Name, req.Password)
	if err != nil {
		writeROSProfileError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"profile": profile})
}

func (a *App) handleROSRenameProfile(w http.ResponseWriter, r *http.Request) {
	var req ros.RenameSetupProfileRequest
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if _, err := a.ROS.RenameProfile(req); err != nil {
		writeROSProfileError(w, err)
		return
	}
	state, err := a.ROS.ProfileState()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, state)
}

func (a *App) handleROSDeleteProfile(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if _, err := a.ROS.DeleteProfile(name); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	state, err := a.ROS.ProfileState()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, state)
}

func (a *App) handleROSStartDrop(w http.ResponseWriter, r *http.Request) {
	var req ros.StartOneTimeDropRequest
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	st, err := a.ROSDrop.Start(req)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, st)
}

func (a *App) handleFSBrowseDirs(w http.ResponseWriter, r *http.Request) {
	rawPath := r.URL.Query().Get("path")
	showHidden := r.URL.Query().Get("show_hidden") == "1" || r.URL.Query().Get("show_hidden") == "true"
	includeFiles := r.URL.Query().Get("include_files") == "1" || r.URL.Query().Get("include_files") == "true"
	res, err := a.Paths.BrowseEntries(rawPath, showHidden, includeFiles)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *App) handleFSMkdir(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ParentDir string `json:"parent_dir"`
		Name      string `json:"name"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	entry, err := a.Paths.CreateSubdirectory(req.ParentDir, req.Name)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, entry)
}

func (a *App) handleFSPickDir(w http.ResponseWriter, r *http.Request) {
	var req struct {
		InitialPath string `json:"initial_path"`
		Prompt      string `json:"prompt"`
	}
	if r.Body != nil {
		_ = decodeJSON(w, r, &req)
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Minute)
	defer cancel()
	res, err := a.Paths.PickDirectory(ctx, req.InitialPath, req.Prompt)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *App) handleROSGetDrop(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, a.ROSDrop.Status())
}

func (a *App) handleROSRevokeDrop(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, a.ROSDrop.Revoke())
}

func (a *App) handleROSSSHPush(w http.ResponseWriter, r *http.Request) {
	var req ros.SSHPushRequest
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := ros.PushSnippetViaSSH(r.Context(), req)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}
