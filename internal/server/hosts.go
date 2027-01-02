package server

import (
	"errors"
	"net/http"
	"regexp"
	"slices"
	"strings"

	"ops-studio/internal/localsettings"
	"ops-studio/internal/probe"
	"ops-studio/internal/remote"
	"ops-studio/internal/sshcfg"
	"ops-studio/internal/tools"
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
	// Tools replaces the plain results with what can be done about them.
	Tools    map[string]*toolStatus `json:"tools"`
	Group    string                 `json:"group,omitempty"`
	HostName string                 `json:"host_name,omitempty"`
	Hidden   bool                   `json:"hidden"`
}

// toolStatus is the state of one tool on one computer.
type toolStatus struct {
	*probe.Result
	Alerts  []tools.Issue `json:"alerts"`
	Actions []offer       `json:"actions"`
	// RowActions has an entry for every row of a table, by the key of the table.
	RowActions map[string][][]offer `json:"row_actions"`
}

// offer is an action that can be chosen, or that would be if it were not for the reason.
type offer struct {
	ID     string `json:"id"`
	Reason string `json:"reason,omitempty"`
}

func newToolStatus(t *tools.Tool, st *probe.Status) *toolStatus {
	result := st.Tools[t.ID]
	state := st.State(t.ID)
	out := &toolStatus{Result: result, Alerts: []tools.Issue{}, Actions: []offer{}, RowActions: make(map[string][][]offer)}
	// Without a reading, a value that is missing says nothing about the computer.
	if len(result.Missing) == 0 && result.Error == "" {
		out.Alerts = append(out.Alerts, t.Alerts(state)...)
	}
	offers := func(table string, row map[string]string) []offer {
		list := []offer{}
		for i := range t.Actions {
			a := &t.Actions[i]
			if a.Row != table {
				continue
			}
			offered, reason := t.Offer(a, tools.Env{State: state, Row: row})
			switch {
			case !offered:
				continue
			case len(result.Missing) > 0:
				reason = "缺少命令: " + strings.Join(result.Missing, "、")
			case result.Error != "":
				reason = "没有读到状态"
			case a.Root && st.Privilege == remote.PrivilegeNone:
				reason = "这个用户没有管理员权限"
			}
			list = append(list, offer{ID: a.ID, Reason: reason})
		}
		return list
	}
	out.Actions = offers("", nil)
	for i := range t.Status.Tables {
		table := &t.Status.Tables[i]
		rows := [][]offer{}
		if reported := result.Tables[table.Key]; reported != nil {
			for _, row := range reported.Rows {
				rows = append(rows, offers(table.Key, table.RowValues(row)))
			}
		}
		out.RowActions[table.Key] = rows
	}
	return out
}

func newHostStatus(st *probe.Status, catalog *tools.Catalog) hostStatus {
	out := hostStatus{Status: st, Tools: make(map[string]*toolStatus)}
	for _, t := range catalog.Tools {
		if st.Tools[t.ID] != nil {
			out.Tools[t.ID] = newToolStatus(t, st)
		}
	}
	return out
}

// handleHosts lists the hosts with what is known about them. It never connects to one.
func (a *App) handleHosts(w http.ResponseWriter, _ *http.Request) {
	hosts, err := a.hosts()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"hosts": hosts})
}

func (a *App) hosts() ([]hostStatus, error) {
	ov, err := a.SSHReader.Overview()
	if err != nil {
		return nil, err
	}
	catalog, err := a.catalog()
	if err != nil {
		return nil, err
	}
	settings, err := localsettings.Load(a.Paths)
	if err != nil {
		return nil, err
	}
	hosts := []hostStatus{}
	for _, h := range manageableHosts(ov.Hosts) {
		st, err := a.Probe.Cached(h.PrimaryAlias)
		if err != nil {
			return nil, err
		}
		host := newHostStatus(st, catalog)
		host.Group, host.HostName = h.Group, h.HostName
		host.Hidden = slices.Contains(settings.HiddenHosts, h.PrimaryAlias)
		hosts = append(hosts, host)
	}
	return hosts, nil
}

// handleHostProbe reads the state of a host and returns it the way the list does, without what the list adds from
// the SSH config.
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
	catalog, err := a.catalog()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, newHostStatus(st, catalog))
}

// forgetHost drops what is saved about a deleted host, so that a later one with the same name starts afresh. A name
// that the SSH config still has elsewhere keeps it.
func (a *App) forgetHost(name string) error {
	alias, err := sshcfg.ValidateAlias(name)
	if err != nil {
		return nil // such a name never had a status
	}
	ov, err := a.SSHReader.Overview()
	if err != nil {
		return err
	}
	if slices.ContainsFunc(ov.Hosts, func(h sshcfg.HostEntry) bool { return h.PrimaryAlias == alias }) {
		return nil
	}
	return errors.Join(a.Probe.Forget(alias), localsettings.Update(a.Paths, func(s *localsettings.Settings) {
		s.HiddenHosts = slices.DeleteFunc(s.HiddenHosts, func(h string) bool { return h == alias })
	}))
}

// followHiddenHosts keeps a host hidden when its SSH name changes.
func (a *App) followHiddenHosts(from []string, to string) error {
	return localsettings.Update(a.Paths, func(s *localsettings.Settings) {
		for i, name := range s.HiddenHosts {
			if slices.Contains(from, name) {
				s.HiddenHosts[i] = to
			}
		}
		slices.Sort(s.HiddenHosts)
		s.HiddenHosts = slices.Compact(s.HiddenHosts)
	})
}
