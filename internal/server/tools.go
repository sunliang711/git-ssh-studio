package server

import (
	"errors"
	"net/http"
	"path/filepath"
	"slices"
	"strconv"
	"strings"

	"ops-studio/internal/jobs"
	"ops-studio/internal/localsettings"
	"ops-studio/internal/probe"
	"ops-studio/internal/sshcfg"
	"ops-studio/internal/tools"
)

// defaultToolsDir is the tools folder of the init repository, or empty when there is none on this computer.
func (a *App) defaultToolsDir() string {
	if a.Paths.InitRepoRoot == "" {
		return ""
	}
	return filepath.Join(a.Paths.InitRepoRoot, "tools")
}

// catalog reads the tools from disk, so that changes to them count at once.
func (a *App) catalog() (*tools.Catalog, error) {
	settings, err := localsettings.Load(a.Paths)
	if err != nil {
		return nil, err
	}
	dir, _, err := localsettings.ResolveWorkDir(a.Paths, settings.ToolsDir, a.defaultToolsDir())
	if err == nil && dir == "" {
		err = errors.New("没有找到 init 仓库，请在设置中指定工具目录")
	}
	if err != nil {
		// The pages must still open, so that the folder can be put right.
		return &tools.Catalog{Tools: []*tools.Tool{}, Errors: []tools.LoadError{{Message: err.Error()}}}, nil
	}
	return tools.Load(dir), nil
}

// toolProbes lists the probes of all tools. Problems with the tools are shown elsewhere.
func (a *App) toolProbes() []probe.Script {
	catalog, err := a.catalog()
	if err != nil {
		return nil
	}
	var out []probe.Script
	for _, t := range catalog.Tools {
		out = append(out, probe.ScriptOf(t))
	}
	return out
}

type toolList struct {
	*tools.Catalog
	Revision tools.Revision `json:"revision"`
}

func (a *App) handleTools(w http.ResponseWriter, r *http.Request) {
	catalog, err := a.catalog()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	list := toolList{Catalog: catalog}
	if catalog.Dir != "" {
		list.Revision = tools.ReadRevision(r.Context(), catalog.Dir)
	}
	writeJSON(w, http.StatusOK, list)
}

// writeJobError adds the code of a refusal, which tells the page what to offer.
func writeJobError(w http.ResponseWriter, err error) {
	var refused *jobs.Error
	if errors.As(err, &refused) {
		writeJSON(w, http.StatusConflict, map[string]string{"error": refused.Message, "code": refused.Code})
		return
	}
	writeError(w, http.StatusBadRequest, err.Error())
}

func (a *App) handleCreatePlan(w http.ResponseWriter, r *http.Request) {
	var req jobs.Request
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	plan, err := a.Jobs.CreatePlan(r.Context(), req)
	if err != nil {
		writeJobError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, plan)
}

// handleStartJob takes a plan and never a command.
func (a *App) handleStartJob(w http.ResponseWriter, r *http.Request) {
	var req struct {
		PlanID       string `json:"plan_id"`
		Confirm      string `json:"confirm"`
		SudoPassword string `json:"sudo_password"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	job, err := a.Jobs.Start(r.Context(), req.PlanID, req.Confirm, req.SudoPassword)
	if err != nil {
		writeJobError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, job)
}

func (a *App) handleJobs(w http.ResponseWriter, _ *http.Request) {
	list, err := a.Jobs.Jobs()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"jobs": list})
}

func (a *App) handleJob(w http.ResponseWriter, r *http.Request) {
	job, err := a.Jobs.Job(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusNotFound, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, job)
}

func (a *App) handleJobLog(w http.ResponseWriter, r *http.Request) {
	offset, err := strconv.ParseInt(r.URL.Query().Get("offset"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "offset 无效")
		return
	}
	part, err := a.Jobs.Log(r.PathValue("id"), offset)
	if err != nil {
		writeError(w, http.StatusNotFound, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, part)
}

func (a *App) handleDeleteJob(w http.ResponseWriter, r *http.Request) {
	if err := a.Jobs.Delete(r.PathValue("id")); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

type remoteSettings struct {
	// ToolsDir is what the user chose, and empty for the default.
	ToolsDir        string   `json:"tools_dir"`
	DefaultToolsDir string   `json:"default_tools_dir"`
	HiddenHosts     []string `json:"hidden_hosts"`
}

func (a *App) handleSettings(w http.ResponseWriter, _ *http.Request) {
	s, err := localsettings.Load(a.Paths)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	hidden := s.HiddenHosts
	if hidden == nil {
		hidden = []string{}
	}
	dir := a.defaultToolsDir()
	if dir != "" {
		dir = a.Paths.CollapseHome(dir)
	}
	writeJSON(w, http.StatusOK, remoteSettings{ToolsDir: s.ToolsDir, DefaultToolsDir: dir, HiddenHosts: hidden})
}

// handleSaveSettings changes the settings that the request names and keeps the others.
func (a *App) handleSaveSettings(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ToolsDir    *string   `json:"tools_dir"`
		HiddenHosts *[]string `json:"hidden_hosts"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.ToolsDir != nil {
		dir := strings.TrimSpace(*req.ToolsDir)
		if strings.ContainsAny(dir, "\r\n\x00") {
			writeError(w, http.StatusBadRequest, "工具目录不能包含换行")
			return
		}
		if _, _, err := localsettings.ResolveWorkDir(a.Paths, dir, ""); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		if dir != "" {
			dir = a.Paths.CollapseHome(filepath.Clean(a.Paths.ExpandHome(dir)))
		}
		req.ToolsDir = &dir
	}
	var hidden []string
	if req.HiddenHosts != nil {
		for _, name := range *req.HiddenHosts {
			alias, err := sshcfg.ValidateAlias(name)
			if err != nil {
				writeError(w, http.StatusBadRequest, err.Error())
				return
			}
			hidden = append(hidden, alias)
		}
		slices.Sort(hidden)
		hidden = slices.Compact(hidden)
	}
	err := localsettings.Update(a.Paths, func(s *localsettings.Settings) {
		if req.ToolsDir != nil {
			s.ToolsDir = *req.ToolsDir
		}
		if req.HiddenHosts != nil {
			s.HiddenHosts = hidden
		}
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	a.handleSettings(w, r)
}
