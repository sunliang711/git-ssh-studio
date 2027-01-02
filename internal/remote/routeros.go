package remote

import (
	"fmt"
	"math"
	"strconv"
	"strings"
)

// RouterOSResource holds parsed fields from `/system resource print`.
type RouterOSResource struct {
	Platform        string
	Version         string
	BoardName       string
	Arch            string
	UptimeSeconds   *int64
	CPUs            *int64
	MemoryTotal     *int64
	MemoryAvailable *int64
	DiskTotal       *int64
	DiskFree        *int64
}

// DisplayOS returns a human-readable OS description for RouterOS.
func (r RouterOSResource) DisplayOS() string {
	base := "MikroTik RouterOS"
	if r.Version != "" {
		base += " " + r.Version
	}
	if r.BoardName != "" {
		base += fmt.Sprintf(" (%s)", r.BoardName)
	}
	return base
}

// ParseRouterOSResource parses the output of RouterOS `/system resource print`.
func ParseRouterOSResource(out string) (RouterOSResource, bool) {
	fields := make(map[string]string)
	for _, raw := range strings.Split(out, "\n") {
		line := strings.TrimSpace(strings.TrimSuffix(raw, "\r"))
		if line == "" {
			continue
		}
		k, v, ok := strings.Cut(line, ":")
		if !ok {
			continue
		}
		key := strings.ToLower(strings.TrimSpace(k))
		val := strings.TrimSpace(v)
		if key != "" && val != "" {
			fields[key] = val
		}
	}

	platform := fields["platform"]
	version := fields["version"]
	board := fields["board-name"]
	arch := fields["architecture-name"]
	if version == "" || (!strings.EqualFold(platform, "MikroTik") && board == "" && arch == "") {
		return RouterOSResource{}, false
	}

	res := RouterOSResource{
		Platform:  platform,
		Version:   version,
		BoardName: board,
		Arch:      arch,
	}
	if n, ok := parseRouterOSUptime(fields["uptime"]); ok {
		res.UptimeSeconds = &n
	}
	if n, err := strconv.ParseInt(fields["cpu-count"], 10, 64); err == nil && n > 0 {
		res.CPUs = &n
	}
	if n, ok := parseRouterOSSize(fields["total-memory"]); ok {
		res.MemoryTotal = &n
	}
	if n, ok := parseRouterOSSize(fields["free-memory"]); ok {
		res.MemoryAvailable = &n
	}
	if n, ok := parseRouterOSSize(fields["total-hdd-space"]); ok {
		res.DiskTotal = &n
	}
	if n, ok := parseRouterOSSize(fields["free-hdd-space"]); ok {
		res.DiskFree = &n
	}
	return res, true
}

func parseRouterOSUptime(s string) (int64, bool) {
	s = strings.TrimSpace(s)
	if s == "" {
		return 0, false
	}
	var total int64
	var num strings.Builder
	matched := false
	for _, r := range s {
		if r >= '0' && r <= '9' {
			num.WriteRune(r)
			continue
		}
		if num.Len() == 0 {
			return 0, false
		}
		v, err := strconv.ParseInt(num.String(), 10, 64)
		if err != nil {
			return 0, false
		}
		num.Reset()
		var mult int64
		switch r {
		case 'w':
			mult = 7 * 86400
		case 'd':
			mult = 86400
		case 'h':
			mult = 3600
		case 'm':
			mult = 60
		case 's':
			mult = 1
		default:
			return 0, false
		}
		total += v * mult
		matched = true
	}
	return total, matched && num.Len() == 0
}

func parseRouterOSSize(s string) (int64, bool) {
	s = strings.TrimSpace(s)
	if s == "" {
		return 0, false
	}
	idx := 0
	for idx < len(s) && ((s[idx] >= '0' && s[idx] <= '9') || s[idx] == '.') {
		idx++
	}
	if idx == 0 {
		return 0, false
	}
	val, err := strconv.ParseFloat(s[:idx], 64)
	if err != nil || val < 0 {
		return 0, false
	}
	unit := strings.ToLower(strings.TrimSpace(s[idx:]))
	var mult float64
	switch unit {
	case "", "b":
		mult = 1
	case "kib":
		mult = 1024
	case "mib":
		mult = 1024 * 1024
	case "gib":
		mult = 1024 * 1024 * 1024
	case "tib":
		mult = 1024 * 1024 * 1024 * 1024
	case "kb":
		mult = 1000
	case "mb":
		mult = 1000 * 1000
	case "gb":
		mult = 1000 * 1000 * 1000
	default:
		return 0, false
	}
	return int64(math.Round(val * mult)), true
}
