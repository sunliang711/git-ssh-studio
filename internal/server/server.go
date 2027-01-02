// Package server exposes the local-only HTTP API and embedded React SPA.
package server

import (
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"path"
	"strings"

	"git-ssh-studio/internal/doctor"
	"git-ssh-studio/internal/gitcfg"
	"git-ssh-studio/internal/gitprofile"
	"git-ssh-studio/internal/paths"
	"git-ssh-studio/internal/ros"
	"git-ssh-studio/internal/safefs"
	"git-ssh-studio/internal/sshcfg"
	"git-ssh-studio/internal/tunnel"
	"git-ssh-studio/internal/ui"
)

// App wires together all backend services for HTTP handling.
type App struct {
	Paths      *paths.Paths
	SafeFS     *safefs.Manager
	GitReader  *gitcfg.Reader
	GitEditor  *gitcfg.Editor
	GitProfile *gitprofile.Service
	SSHReader  *sshcfg.Reader
	SSHEditor  *sshcfg.Editor
	Tunnel     *tunnel.Manager
	Doctor     *doctor.Runner
	ROS        *ros.Service
	ROSDrop    *ros.DropManager
	UI         fs.FS
	ListenHost string
}

// NewApp constructs a wired App from discovered Paths.
func NewApp(p *paths.Paths) *App {
	sfs := &safefs.Manager{
		BackupDir:       p.BackupDir,
		IsSensitivePath: p.IsSensitivePath,
	}
	gr := &gitcfg.Reader{Paths: p}
	ge := &gitcfg.Editor{Paths: p, SafeFS: sfs, Reader: gr}
	sr := &sshcfg.Reader{Paths: p}
	se := &sshcfg.Editor{Paths: p, SafeFS: sfs, Reader: sr}
	tm := &tunnel.Manager{Paths: p}
	dr := &doctor.Runner{Paths: p, Git: gr, SSH: sr, Tunnel: tm}
	rs := &ros.Service{Paths: p, SafeFS: sfs}

	return &App{
		Paths:      p,
		SafeFS:     sfs,
		GitReader:  gr,
		GitEditor:  ge,
		GitProfile: &gitprofile.Service{Paths: p, SafeFS: sfs},
		SSHReader:  sr,
		SSHEditor:  se,
		Tunnel:     tm,
		Doctor:     dr,
		ROS:        rs,
		ROSDrop:    &ros.DropManager{},
		UI:         ui.Dist(),
	}
}

// Handler returns the HTTP handler with local-origin security guards and SPA fallback.
func (a *App) Handler() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})

	// Doctor & backups
	mux.HandleFunc("GET /api/doctor", a.handleDoctor)
	mux.HandleFunc("GET /api/backups", a.handleListBackups)
	mux.HandleFunc("POST /api/backups/{id}/restore", a.handleRestoreBackup)

	// Git
	mux.HandleFunc("GET /api/git", a.handleGitOverview)
	mux.HandleFunc("GET /api/git/file", a.handleGitInspectFile)
	mux.HandleFunc("POST /api/git/config", a.handleGitUpdateConfig)
	mux.HandleFunc("POST /api/git/batch", a.handleGitBatch)
	mux.HandleFunc("POST /api/git/simulate", a.handleGitSimulate)
	mux.HandleFunc("POST /api/git/global", a.handleGitGlobal)
	mux.HandleFunc("POST /api/git/signing", a.handleGitSigning)
	mux.HandleFunc("POST /api/git/includeif", a.handleGitUpsertIncludeIf)
	mux.HandleFunc("DELETE /api/git/includeif", a.handleGitDeleteIncludeIf)
	mux.HandleFunc("POST /api/git/allowed-signers", a.handleGitAllowedSigners)
	mux.HandleFunc("POST /api/git/credential-helpers", a.handleGitCredentialHelpers)

	// Git profiles shared between machines
	mux.HandleFunc("GET /api/git/profiles", a.handleGitProfileState)
	mux.HandleFunc("POST /api/git/profiles/work-dir", gitProfileHandler(a.GitProfile.SetWorkDir))
	mux.HandleFunc("POST /api/git/profiles/layer", gitProfileHandler(a.GitProfile.SaveLayer))
	mux.HandleFunc("POST /api/git/profiles/file", gitProfileHandler(a.GitProfile.SaveFile))
	mux.HandleFunc("POST /api/git/profiles/settings", gitProfileHandler(a.GitProfile.SaveSettings))
	mux.HandleFunc("POST /api/git/profiles/machines", gitProfileHandler(a.GitProfile.CreateMachine))
	mux.HandleFunc("POST /api/git/profiles/machines/rename", gitProfileHandler(a.GitProfile.RenameMachine))
	mux.HandleFunc("DELETE /api/git/profiles/machines/{name}", a.handleGitProfileDeleteMachine)
	mux.HandleFunc("GET /api/git/profiles/import", a.handleGitProfileImportPreview)
	mux.HandleFunc("POST /api/git/profiles/import", gitProfileHandler(a.GitProfile.Import))
	mux.HandleFunc("GET /api/git/profiles/export", a.handleGitProfileExport)
	mux.HandleFunc("POST /api/git/profiles/target", gitProfileHandler(a.GitProfile.SetTarget))
	mux.HandleFunc("POST /api/git/profiles/apply", a.handleGitProfileApply)

	// SSH
	mux.HandleFunc("GET /api/ssh", a.handleSSHOverview)
	mux.HandleFunc("GET /api/ssh/resolve/{alias}", a.handleSSHResolve)
	mux.HandleFunc("POST /api/ssh/probe/{alias}", a.handleSSHProbe)
	mux.HandleFunc("POST /api/ssh/hosts", a.handleSSHUpsertHost)
	mux.HandleFunc("DELETE /api/ssh/hosts", a.handleSSHDeleteHost)
	mux.HandleFunc("POST /api/ssh/hosts/move", a.handleSSHMoveHost)
	mux.HandleFunc("POST /api/ssh/enable-orbstack", a.handleSSHEnableOrbStack)
	mux.HandleFunc("POST /api/ssh/migrate-legacy-local", a.handleSSHMigrateLegacyLocal)
	mux.HandleFunc("POST /api/ssh/known-hosts/scan", a.handleSSHScanKnownHosts)
	mux.HandleFunc("POST /api/ssh/known-hosts/clean", a.handleSSHCleanKnownHost)

	// Tunnels (sshTunnel)
	mux.HandleFunc("GET /api/tunnels", a.handleTunnelList)
	mux.HandleFunc("POST /api/tunnels", a.handleTunnelStart)
	mux.HandleFunc("DELETE /api/tunnels/{name}", a.handleTunnelDelete)
	mux.HandleFunc("POST /api/tunnels/{name}/reconnect", a.handleTunnelReconnect)
	mux.HandleFunc("POST /api/tunnels/{name}/stop", a.handleTunnelStop)
	mux.HandleFunc("GET /api/tunnels/{name}/log", a.handleTunnelLog)

	// RouterOS (portMapping & ros-setup)
	mux.HandleFunc("POST /api/ros/port-mapping", a.handleROSPortMapping)
	mux.HandleFunc("POST /api/ros/setup", a.handleROSSetup)
	mux.HandleFunc("POST /api/ros/setup/snippet", a.handleROSSetupSnippet)
	mux.HandleFunc("POST /api/ros/setup/drop", a.handleROSStartDrop)
	mux.HandleFunc("GET /api/ros/setup/drop", a.handleROSGetDrop)
	mux.HandleFunc("DELETE /api/ros/setup/drop", a.handleROSRevokeDrop)
	mux.HandleFunc("POST /api/ros/setup/push", a.handleROSSSHPush)
	mux.HandleFunc("GET /api/ros/profiles", a.handleROSListProfiles)
	mux.HandleFunc("POST /api/ros/profiles", a.handleROSSaveProfile)
	mux.HandleFunc("POST /api/ros/profiles/work-dir", a.handleROSSetProfileWorkDir)
	mux.HandleFunc("POST /api/ros/profiles/unlock", a.handleROSUnlockProfile)
	mux.HandleFunc("POST /api/ros/profiles/rename", a.handleROSRenameProfile)
	mux.HandleFunc("DELETE /api/ros/profiles/{name}", a.handleROSDeleteProfile)

	// Local directory browser (for ros-setup profile work_dir)
	mux.HandleFunc("GET /api/fs/dirs", a.handleFSBrowseDirs)
	mux.HandleFunc("POST /api/fs/mkdir", a.handleFSMkdir)
	mux.HandleFunc("POST /api/fs/pick-dir", a.handleFSPickDir)

	// Embedded React SPA
	mux.Handle("/", a.spaHandler())

	return securityMiddleware(mux, a.ListenHost)
}

func securityMiddleware(next http.Handler, listenHost string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !isAllowedHostHeader(r.Host, listenHost) {
			writeError(w, http.StatusForbidden, "forbidden Host header")
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Method != http.MethodOptions {
			if origin := r.Header.Get("Origin"); origin != "" && !isAllowedOrigin(origin, r.Host) {
				writeError(w, http.StatusForbidden, "forbidden Origin header")
				return
			}
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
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

func isLoopbackHost(host string) bool {
	h := strings.ToLower(strings.TrimSpace(extractHost(host)))
	if h == "127.0.0.1" || h == "localhost" || h == "::1" {
		return true
	}
	ip := net.ParseIP(h)
	return ip != nil && ip.IsLoopback()
}

func isWildcardHost(host string) bool {
	h := strings.TrimSpace(strings.Trim(host, "[]"))
	ip := net.ParseIP(h)
	return ip != nil && ip.IsUnspecified()
}

func isAllowedHostHeader(reqHost, listenHost string) bool {
	if reqHost == "" {
		return true
	}
	lh := strings.ToLower(strings.TrimSpace(strings.Trim(listenHost, "[]")))
	if lh == "" || isLoopbackHost(lh) {
		return isLoopbackHost(reqHost)
	}
	if isWildcardHost(lh) {
		return true
	}
	rh := strings.ToLower(strings.TrimSpace(extractHost(reqHost)))
	return isLoopbackHost(rh) || rh == lh
}

func isAllowedOrigin(origin, reqHost string) bool {
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return false
	}
	if isLoopbackHost(u.Hostname()) {
		return true
	}
	return originMatchesRequestHost(u, reqHost)
}

func originMatchesRequestHost(u *url.URL, reqHost string) bool {
	if reqHost == "" {
		return false
	}
	if strings.EqualFold(u.Host, reqHost) {
		return true
	}
	reqHostname, reqPort, err := net.SplitHostPort(reqHost)
	if err != nil {
		reqHostname = strings.Trim(reqHost, "[]")
		reqPort = ""
	}
	if !strings.EqualFold(u.Hostname(), reqHostname) {
		return false
	}
	defaultPort := map[string]string{"http": "80", "https": "443"}[u.Scheme]
	origPort := u.Port()
	if origPort == "" {
		origPort = defaultPort
	}
	if reqPort == "" {
		reqPort = defaultPort
	}
	return origPort == reqPort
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
