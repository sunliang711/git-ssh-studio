// Package server exposes the local-only HTTP API and embedded React SPA.
package server

import (
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net"
	"net/http"
	"path"
	"strings"

	"ops-studio/internal/doctor"
	"ops-studio/internal/gitcfg"
	"ops-studio/internal/gitprofile"
	"ops-studio/internal/jobs"
	"ops-studio/internal/paths"
	"ops-studio/internal/probe"
	"ops-studio/internal/ros"
	"ops-studio/internal/safefs"
	"ops-studio/internal/sshcfg"
	"ops-studio/internal/tunnel"
	"ops-studio/internal/ui"
)

// App wires together all backend services for HTTP handling.
type App struct {
	Paths      *paths.Paths
	SafeFS     *safefs.Manager
	GitReader  *gitcfg.Reader
	GitProfile *gitprofile.Service
	SSHReader  *sshcfg.Reader
	SSHEditor  *sshcfg.Editor
	Tunnel     *tunnel.Manager
	Probe      *probe.Service
	Jobs       *jobs.Service
	Doctor     *doctor.Runner
	ROS        *ros.Service
	ROSDrop    *ros.DropManager
	UI         fs.FS
	// Token opens the page, see LoadToken. Without one every API call is refused.
	Token string
	// DevOrigin is the address of the front-end dev server, which may call the API from its own port.
	DevOrigin string
}

// NewApp constructs a wired App from discovered Paths.
func NewApp(p *paths.Paths) *App {
	sfs := &safefs.Manager{
		BackupDir:       p.BackupDir,
		IsSensitivePath: p.IsSensitivePath,
	}
	gr := &gitcfg.Reader{Paths: p}
	sr := &sshcfg.Reader{Paths: p}
	se := &sshcfg.Editor{Paths: p, SafeFS: sfs, Reader: sr}
	tm := &tunnel.Manager{Paths: p}
	dr := &doctor.Runner{Paths: p, Git: gr, SSH: sr, Tunnel: tm}
	rs := &ros.Service{Paths: p, SafeFS: sfs}

	app := &App{
		Paths:      p,
		SafeFS:     sfs,
		GitReader:  gr,
		GitProfile: &gitprofile.Service{Paths: p, SafeFS: sfs},
		SSHReader:  sr,
		SSHEditor:  se,
		Tunnel:     tm,
		Probe:      probe.NewService(p),
		Doctor:     dr,
		ROS:        rs,
		ROSDrop:    &ros.DropManager{},
		UI:         ui.Dist(),
	}
	app.Probe.Tools = app.toolProbes
	app.Jobs = jobs.NewService(p, app.Probe, app.catalog)
	return app
}

// Handler returns the HTTP handler with local-origin security guards and SPA fallback.
func (a *App) Handler() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})

	mux.HandleFunc("POST /api/session", a.handleStartSession)
	a.apiRoutes(func(pattern string, handler func(http.ResponseWriter, *http.Request)) {
		mux.HandleFunc(pattern, a.requireSession(handler))
	})

	// Embedded React SPA
	mux.Handle("/", a.spaHandler())

	return securityMiddleware(mux, a.DevOrigin)
}

// apiRoutes registers every API endpoint that needs a session, which is all but the one that starts it. It is
// the only list of them, so that tests can go through all.
func (a *App) apiRoutes(handle func(pattern string, handler func(http.ResponseWriter, *http.Request))) {
	handle("GET /api/session", a.handleGetSession)

	// Doctor & backups
	handle("GET /api/doctor", a.handleDoctor)
	handle("GET /api/backups", a.handleListBackups)
	handle("POST /api/backups/{id}/restore", a.handleRestoreBackup)

	// Git
	handle("GET /api/git", a.handleGitOverview)
	handle("POST /api/git/simulate", a.handleGitSimulate)

	// Git profiles shared between machines
	handle("GET /api/git/profiles", a.handleGitProfileState)
	handle("POST /api/git/profiles/work-dir", gitProfileHandler(a.GitProfile.SetWorkDir))
	handle("POST /api/git/profiles/layer", gitProfileHandler(a.GitProfile.SaveLayer))
	handle("POST /api/git/profiles/file", gitProfileHandler(a.GitProfile.SaveFile))
	handle("POST /api/git/profiles/settings", gitProfileHandler(a.GitProfile.SaveSettings))
	handle("POST /api/git/profiles/machines", gitProfileHandler(a.GitProfile.CreateMachine))
	handle("POST /api/git/profiles/machines/rename", gitProfileHandler(a.GitProfile.RenameMachine))
	handle("DELETE /api/git/profiles/machines/{name}", a.handleGitProfileDeleteMachine)
	handle("GET /api/git/profiles/import", a.handleGitProfileImportPreview)
	handle("POST /api/git/profiles/import", gitProfileHandler(a.GitProfile.Import))
	handle("GET /api/git/profiles/export", a.handleGitProfileExport)
	handle("POST /api/git/profiles/target", gitProfileHandler(a.GitProfile.SetTarget))
	handle("POST /api/git/profiles/apply", a.handleGitProfileApply)

	// SSH
	handle("GET /api/ssh", a.handleSSHOverview)
	handle("GET /api/ssh/resolve/{alias}", a.handleSSHResolve)
	handle("POST /api/ssh/probe/{alias}", a.handleSSHProbe)
	handle("POST /api/ssh/hosts", a.handleSSHUpsertHost)
	handle("DELETE /api/ssh/hosts", a.handleSSHDeleteHost)
	handle("POST /api/ssh/hosts/move", a.handleSSHMoveHost)
	handle("POST /api/ssh/enable-orbstack", a.handleSSHEnableOrbStack)
	handle("POST /api/ssh/migrate-legacy-local", a.handleSSHMigrateLegacyLocal)
	handle("POST /api/ssh/known-hosts/scan", a.handleSSHScanKnownHosts)
	handle("POST /api/ssh/known-hosts/clean", a.handleSSHCleanKnownHost)

	// State of remote computers
	handle("GET /api/hosts", a.handleHosts)
	handle("POST /api/hosts/{alias}/probe", a.handleHostProbe)

	// Tools for remote computers
	handle("GET /api/tools", a.handleTools)
	handle("POST /api/plans", a.handleCreatePlan)
	handle("POST /api/jobs", a.handleStartJob)
	handle("GET /api/jobs", a.handleJobs)
	handle("GET /api/jobs/{id}", a.handleJob)
	handle("GET /api/jobs/{id}/log", a.handleJobLog)
	handle("DELETE /api/jobs/{id}", a.handleDeleteJob)
	handle("GET /api/settings", a.handleSettings)
	handle("PUT /api/settings", a.handleSaveSettings)

	// Tunnels (sshTunnel)
	handle("GET /api/tunnels", a.handleTunnelList)
	handle("POST /api/tunnels", a.handleTunnelStart)
	handle("DELETE /api/tunnels/{name}", a.handleTunnelDelete)
	handle("POST /api/tunnels/{name}/reconnect", a.handleTunnelReconnect)
	handle("POST /api/tunnels/{name}/stop", a.handleTunnelStop)
	handle("GET /api/tunnels/{name}/log", a.handleTunnelLog)

	// RouterOS (portMapping & ros-setup)
	handle("POST /api/ros/port-mapping", a.handleROSPortMapping)
	handle("POST /api/ros/setup", a.handleROSSetup)
	handle("POST /api/ros/setup/snippet", a.handleROSSetupSnippet)
	handle("POST /api/ros/setup/drop", a.handleROSStartDrop)
	handle("GET /api/ros/setup/drop", a.handleROSGetDrop)
	handle("DELETE /api/ros/setup/drop", a.handleROSRevokeDrop)
	handle("POST /api/ros/setup/push", a.handleROSSSHPush)
	handle("GET /api/ros/profiles", a.handleROSListProfiles)
	handle("POST /api/ros/profiles", a.handleROSSaveProfile)
	handle("POST /api/ros/profiles/work-dir", a.handleROSSetProfileWorkDir)
	handle("POST /api/ros/profiles/unlock", a.handleROSUnlockProfile)
	handle("POST /api/ros/profiles/rename", a.handleROSRenameProfile)
	handle("DELETE /api/ros/profiles/{name}", a.handleROSDeleteProfile)

	// Local directory browser (for ros-setup profile work_dir)
	handle("GET /api/fs/dirs", a.handleFSBrowseDirs)
	handle("POST /api/fs/mkdir", a.handleFSMkdir)
	handle("POST /api/fs/pick-dir", a.handleFSPickDir)
}

// securityMiddleware keeps other web pages out: the Host check stops names that were pointed at this computer,
// and the Origin check stops pages served from any other address or port.
func securityMiddleware(next http.Handler, devOrigin string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !IsLoopbackHost(r.Host) {
			writeError(w, http.StatusForbidden, "forbidden Host header")
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			origin := r.Header.Get("Origin")
			if !strings.EqualFold(origin, "http://"+r.Host) && (devOrigin == "" || origin != devOrigin) {
				writeError(w, http.StatusForbidden, "forbidden Origin header")
				return
			}
		}
		// A page on another port counts as the same site, so it could otherwise frame this one and steal clicks.
		w.Header().Set("Content-Security-Policy", "frame-ancestors 'none'")
		next.ServeHTTP(w, r)
	})
}

func extractHost(hostPort string) string {
	if hostPort == "" {
		return ""
	}
	if h, _, err := net.SplitHostPort(hostPort); err == nil {
		return h
	}
	return strings.Trim(hostPort, "[]")
}

// IsLoopbackHost reports whether a host, with or without a port, is this computer itself.
func IsLoopbackHost(host string) bool {
	h := strings.ToLower(strings.TrimSpace(extractHost(host)))
	if h == "127.0.0.1" || h == "localhost" || h == "::1" {
		return true
	}
	ip := net.ParseIP(h)
	return ip != nil && ip.IsLoopback()
}

func (a *App) spaHandler() http.Handler {
	fileServer := http.FileServer(http.FS(a.UI))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			writeError(w, http.StatusNotFound, "api endpoint not found")
			return
		}
		clean := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if clean == "" || clean == "." {
			clean = "index.html"
		}
		if info, err := fs.Stat(a.UI, clean); err == nil && !info.IsDir() {
			fileServer.ServeHTTP(w, r)
			return
		}
		// Fallback to index.html for client-side routes.
		raw, err := fs.ReadFile(a.UI, "index.html")
		if err != nil {
			http.Error(w, "UI assets not found", http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write(raw)
	})
}

func decodeJSON(w http.ResponseWriter, r *http.Request, dst any) error {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(dst); err != nil {
		if errors.Is(err, io.EOF) {
			return errors.New("请求体不能为空")
		}
		return err
	}
	return nil
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}
