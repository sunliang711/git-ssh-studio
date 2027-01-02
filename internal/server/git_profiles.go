package server

import (
	"errors"
	"net/http"

	"git-ssh-studio/internal/gitprofile"
)

func writeGitProfileResult(w http.ResponseWriter, res any, err error) {
	switch {
	case err == nil:
		writeJSON(w, http.StatusOK, res)
	case errors.Is(err, gitprofile.ErrNotFound):
		writeError(w, http.StatusNotFound, err.Error())
	case errors.Is(err, gitprofile.ErrExists), errors.Is(err, gitprofile.ErrChanged):
		writeError(w, http.StatusConflict, err.Error())
	default:
		writeError(w, http.StatusBadRequest, err.Error())
	}
}

// gitProfileHandler serves a profile edit that takes a JSON body and returns the new page state.
func gitProfileHandler[Req any](edit func(Req) (*gitprofile.State, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req Req
		if err := decodeJSON(w, r, &req); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		res, err := edit(req)
		writeGitProfileResult(w, res, err)
	}
}

func (a *App) handleGitProfileState(w http.ResponseWriter, _ *http.Request) {
	res, err := a.GitProfile.State()
	writeGitProfileResult(w, res, err)
}

func (a *App) handleGitProfileDeleteMachine(w http.ResponseWriter, r *http.Request) {
	res, err := a.GitProfile.DeleteMachine(r.PathValue("name"))
	writeGitProfileResult(w, res, err)
}

func (a *App) handleGitProfileImportPreview(w http.ResponseWriter, r *http.Request) {
	res, err := a.GitProfile.PreviewImport(r.URL.Query().Get("machine"))
	writeGitProfileResult(w, res, err)
}

func (a *App) handleGitProfileExport(w http.ResponseWriter, r *http.Request) {
	res, err := a.GitProfile.Export(r.URL.Query().Get("machine"))
	writeGitProfileResult(w, res, err)
}

func (a *App) handleGitProfileApply(w http.ResponseWriter, r *http.Request) {
	var req gitprofile.ApplyRequest
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := a.GitProfile.Apply(r.Context(), req)
	writeGitProfileResult(w, res, err)
}
