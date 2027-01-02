package server

import (
	"net/http"
	"slices"

	"ops-studio/internal/localsettings"
	"ops-studio/internal/sshcfg"
)

type settingsResponse struct {
	// ConfiguredWorkDir is what the user chose, and empty for the default.
	ConfiguredWorkDir string   `json:"configured_work_dir,omitempty"`
	DisplayWorkDir    string   `json:"display_work_dir"`
	DefaultWorkDir    string   `json:"default_work_dir"`
	IsCustomWorkDir   bool     `json:"is_custom_work_dir"`
	HiddenHosts       []string `json:"hidden_hosts"`
}

func (a *App) handleSettings(w http.ResponseWriter, _ *http.Request) {
	s, err := localsettings.Load(a.Paths)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	res := settingsResponse{
		ConfiguredWorkDir: s.WorkDir,
		DisplayWorkDir:    s.WorkDir,
		DefaultWorkDir:    a.Paths.CollapseHome(a.Paths.StateDir),
		IsCustomWorkDir:   s.WorkDir != "",
		HiddenHosts:       s.HiddenHosts,
	}
	// A directory that was written by hand and makes no sense is shown as it is, so that it can be put right here.
	if dir, _, err := localsettings.WorkDir(a.Paths); err == nil {
		res.DisplayWorkDir = a.Paths.CollapseHome(dir)
	}
	if res.HiddenHosts == nil {
		res.HiddenHosts = []string{}
	}
	writeJSON(w, http.StatusOK, res)
}

// handleSaveSettings changes the settings that the request names and keeps the others.
func (a *App) handleSaveSettings(w http.ResponseWriter, r *http.Request) {
	var req struct {
		WorkDir *string `json:"work_dir"`
		// CopyProfiles takes the profiles along to the new work directory.
		CopyProfiles bool      `json:"copy_profiles"`
		HiddenHosts  *[]string `json:"hidden_hosts"`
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
	if req.WorkDir != nil {
		if err := localsettings.SetWorkDir(a.Paths, *req.WorkDir, req.CopyProfiles); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
	}
	if req.HiddenHosts != nil {
		err := localsettings.Update(a.Paths, func(s *localsettings.Settings) { s.HiddenHosts = hidden })
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
	}
	a.handleSettings(w, r)
}
