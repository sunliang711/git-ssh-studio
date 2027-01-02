package probe

import (
	"strconv"

	"ops-studio/internal/tools"
)

// ScriptOf returns the probe of a tool.
func ScriptOf(t *tools.Tool) Script {
	return Script{
		ID: t.ID, Content: t.ProbeScript, Root: t.Probe.Root != "",
		Timeout: t.Probe.Timeout.Duration(defaultTimeout), Commands: t.Requires.Commands,
	}
}

// State returns what is known about a tool in the form that conditions are checked against.
func (s *Status) State(tool string) tools.State {
	return toState(s.Host, s.Tools[tool], s.Elevated)
}

// State is the same for a report that was not saved.
func (r *Report) State(tool string) tools.State {
	var host *Host
	if common := r.Results[commonID]; common != nil {
		host = hostFacts(common.Values)
	}
	return toState(host, r.Results[tool], r.Elevated)
}

func toState(h *Host, r *Result, elevated bool) tools.State {
	state := tools.State{Host: h.values(), Elevated: elevated}
	if r == nil {
		return state
	}
	state.Read = r.Error == ""
	state.Values = r.Values
	state.Tables = make(map[string][][]string, len(r.Tables))
	state.Truncated = make(map[string]bool)
	for key, t := range r.Tables {
		state.Tables[key], state.Truncated[key] = t.Rows, t.Truncated
	}
	return state
}

// values names the facts the way manifests refer to them. Unknown ones are absent.
func (h *Host) values() map[string]string {
	out := make(map[string]string)
	if h == nil {
		return out
	}
	for key, v := range map[string]string{
		"system": h.System, "os": h.OS, "kernel": h.Kernel, "arch": h.Arch, "user": h.User,
		"ssh_client_ip": h.SSHClientIP, "machine_id": h.MachineID,
	} {
		if v != "" {
			out[key] = v
		}
	}
	for key, n := range map[string]*int64{
		"uptime_seconds": h.UptimeSeconds, "cpus": h.CPUs, "memory_total": h.MemoryTotal,
		"memory_available": h.MemoryAvailable, "disk_total": h.DiskTotal, "disk_free": h.DiskFree,
	} {
		if n != nil {
			out[key] = strconv.FormatInt(*n, 10)
		}
	}
	if h.Container != nil {
		out["container"] = strconv.FormatBool(*h.Container)
	}
	return out
}
