package server

import (
	"net/http"
	"regexp"

	"ops-studio/internal/probe"
	"ops-studio/internal/sshcfg"
)

// Services that only speak Git have no shell to look at.
var gitServer = regexp.MustCompile(`(?i)(^|\.)(github|gitlab|gitee|bitbucket|codeberg)\.(com|org)$`)

// manageableHosts lists the SSH hosts that may be computers: every name once, without patterns and Git servers.
func manageableHosts(all []sshcfg.HostEntry) []sshcfg.HostEntry {
	var out []sshcfg.HostEntry
	for _, h := range all {
		if _, err := sshcfg.ValidateAlias(h.PrimaryAlias); err != nil || h.Kind != "host" || h.OverriddenBy != "" {
			continue
		}
		if gitServer.MatchString(h.PrimaryAlias) || gitServer.MatchString(h.HostName) {
			continue
		}
		out = append(out, h)
	}
	return out
}

type hostStatus struct {
	*probe.Status
	Group    string `json:"group,omitempty"`
	HostName string `json:"host_name,omitempty"`
}

// handleHosts lists the hosts with what is known about them. It never connects to one.
func (a *App) handleHosts(w http.ResponseWriter, _ *http.Request) {
	ov, err := a.SSHReader.Overview()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	hosts := []hostStatus{}
	for _, h := range manageableHosts(ov.Hosts) {
		st, err := a.Probe.Cached(h.PrimaryAlias)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		hosts = append(hosts, hostStatus{Status: st, Group: h.Group, HostName: h.HostName})
	}
	writeJSON(w, http.StatusOK, map[string]any{"hosts": hosts})
}

func (a *App) handleHostProbe(w http.ResponseWriter, r *http.Request) {
	var req struct {
		SudoPassword string `json:"sudo_password"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	st, err := a.Probe.Probe(r.Context(), r.PathValue("alias"), req.SudoPassword)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, st)
}
