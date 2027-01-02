package server

import (
	"errors"
	"net/http"
	"slices"
	"strconv"

	"ops-studio/internal/jobs"
	"ops-studio/internal/localsettings"
	"ops-studio/internal/probe"
	"ops-studio/internal/sshcfg"
	"ops-studio/internal/tools"
)

// useTools sets the tools for remote computers.
func (a *App) useTools(catalog *tools.Catalog) {
	a.Probe.Tools = nil
	for _, t := range catalog.Tools {
		a.Probe.Tools = append(a.Probe.Tools, probe.ScriptOf(t))
	}
	a.Jobs = jobs.NewService(a.Paths, a.Probe, catalog)
}

func (a *App) handleTools(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, a.Jobs.Tools)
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
	HiddenHosts []string `json:"hidden_hosts"`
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
	writeJSON(w, http.StatusOK, remoteSettings{HiddenHosts: hidden})
}

// handleSaveSettings changes the settings that the request names and keeps the others.
func (a *App) handleSaveSettings(w http.ResponseWriter, r *http.Request) {
	var req struct {
		HiddenHosts *[]string `json:"hidden_hosts"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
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
