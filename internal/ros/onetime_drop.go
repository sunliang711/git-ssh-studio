package ros

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"net"
	"net/http"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const defaultDropTTL = 10 * time.Minute

// DropURL describes one LAN-reachable fetch URL for an ephemeral setup.rsc drop.
type DropURL struct {
	Interface string `json:"interface"`
	IP        string `json:"ip"`
	URL       string `json:"url"`
	FetchCmd  string `json:"fetch_cmd"`
}

// OneTimeDropStatus describes the current state of the ephemeral LAN script server.
type OneTimeDropStatus struct {
	Active       bool      `json:"active"`
	Status       string    `json:"status"` // "idle" | "active" | "fetched" | "expired" | "revoked"
	Filename     string    `json:"filename,omitempty"`
	Port         int       `json:"port,omitempty"`
	TokenPreview string    `json:"token_preview,omitempty"`
	ExpiresAt    string    `json:"expires_at,omitempty"`
	FetchedAt    string    `json:"fetched_at,omitempty"`
	URLs         []DropURL `json:"urls,omitempty"`
	ResetCmd     string    `json:"reset_cmd,omitempty"`
}

// StartOneTimeDropRequest configures a single-use LAN HTTP drop for setup.rsc.
type StartOneTimeDropRequest struct {
	Script     string `json:"script"`
	Filename   string `json:"filename,omitempty"`
	TTLSeconds int    `json:"ttl_seconds,omitempty"`
}

// DropManager manages at most one active single-use LAN HTTP drop purely in memory.
type DropManager struct {
	mu      sync.Mutex
	current *activeDrop
	last    OneTimeDropStatus
}

type activeDrop struct {
	token    string
	filename string
	script   []byte
	port     int
	expires  time.Time
	server   *http.Server
	ln       net.Listener
	timer    *time.Timer
	used     atomic.Bool
	closed   atomic.Bool
}

// Start creates a new single-use LAN HTTP listener (revoking any previous active drop).
func (m *DropManager) Start(req StartOneTimeDropRequest) (OneTimeDropStatus, error) {
	if strings.TrimSpace(req.Script) == "" {
		return OneTimeDropStatus{}, fmt.Errorf("脚本内容为空，请先生成 setup.rsc")
	}
	filename := sanitizeDropFilename(req.Filename)
	ttl := defaultDropTTL
	if req.TTLSeconds > 0 {
		if req.TTLSeconds < 30 || req.TTLSeconds > 3600 {
			return OneTimeDropStatus{}, fmt.Errorf("ttl_seconds 必须在 30-3600 秒之间")
		}
		ttl = time.Duration(req.TTLSeconds) * time.Second
	}

	tokenBytes := make([]byte, 16)
	if _, err := rand.Read(tokenBytes); err != nil {
		return OneTimeDropStatus{}, fmt.Errorf("生成一次性 Token 失败: %w", err)
	}
	token := hex.EncodeToString(tokenBytes)

	ln, err := net.Listen("tcp4", "0.0.0.0:0")
	if err != nil {
		return OneTimeDropStatus{}, fmt.Errorf("启动临时局域网监听失败: %w", err)
	}
	port := ln.Addr().(*net.TCPAddr).Port
	expectedPath := "/fetch/" + token + "/" + filename

	m.mu.Lock()
	if m.current != nil {
		m.closeLocked("revoked")
	}

	drop := &activeDrop{
		token:    token,
		filename: filename,
		script:   []byte(req.Script),
		port:     port,
		expires:  time.Now().Add(ttl),
		ln:       ln,
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET "+expectedPath, func(w http.ResponseWriter, r *http.Request) {
		if drop.closed.Load() || time.Now().After(drop.expires) {
			http.NotFound(w, r)
			return
		}
		if !drop.used.CompareAndSwap(false, true) {
			http.Error(w, "one-time link already consumed", http.StatusGone)
			return
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", drop.filename))
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(drop.script)
		go m.markFetched(drop)
	})

	drop.server = &http.Server{
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
		WriteTimeout:      10 * time.Second,
		IdleTimeout:       15 * time.Second,
	}
	drop.timer = time.AfterFunc(ttl, func() {
		m.markExpired(drop)
	})

	urls := buildDropURLs(port, token, filename)
	status := OneTimeDropStatus{
		Active:       true,
		Status:       "active",
		Filename:     filename,
		Port:         port,
		TokenPreview: token[:8] + "…",
		ExpiresAt:    drop.expires.Format(time.RFC3339),
		URLs:         urls,
		ResetCmd:     fmt.Sprintf("/system/reset-configuration no-defaults=yes skip-backup=yes run-after-reset=%s", filename),
	}
	m.current = drop
	m.last = status
	m.mu.Unlock()

	go func() {
		_ = drop.server.Serve(ln)
	}()

	return status, nil
}

// Status returns the active drop status or the most recent terminal status.
func (m *DropManager) Status() OneTimeDropStatus {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.current == nil {
		if m.last.Status == "" {
			return OneTimeDropStatus{Active: false, Status: "idle"}
		}
		return m.last
	}
	if time.Now().After(m.current.expires) {
		m.closeLocked("expired")
		return m.last
	}
	return m.last
}

// Revoke immediately terminates the active one-time drop if any.
func (m *DropManager) Revoke() OneTimeDropStatus {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.current != nil {
		m.closeLocked("revoked")
	} else if m.last.Status == "" {
		m.last = OneTimeDropStatus{Active: false, Status: "idle"}
	}
	return m.last
}

func (m *DropManager) markFetched(target *activeDrop) {
	// Wait briefly so the HTTP response finishes flushing before closing the listener.
	time.Sleep(150 * time.Millisecond)
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.current != target {
		return
	}
	m.closeLocked("fetched")
}

func (m *DropManager) markExpired(target *activeDrop) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.current != target {
		return
	}
	m.closeLocked("expired")
}

func (m *DropManager) closeLocked(reason string) {
	d := m.current
	if d == nil {
		return
	}
	d.closed.Store(true)
	if d.timer != nil {
		d.timer.Stop()
	}
	// Clear script buffer from memory.
	for i := range d.script {
		d.script[i] = 0
	}
	d.script = nil
	srv := d.server
	m.current = nil

	nowStr := time.Now().Format(time.RFC3339)
	next := m.last
	next.Active = false
	next.Status = reason
	next.URLs = nil
	if reason == "fetched" {
		next.FetchedAt = nowStr
	}
	m.last = next

	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_ = srv.Shutdown(ctx)
	}()
}

func sanitizeDropFilename(raw string) string {
	name := strings.TrimSpace(raw)
	if name == "" {
		return "setup.rsc"
	}
	if strings.ContainsAny(name, `/\ `) || !strings.HasSuffix(name, ".rsc") {
		return "setup.rsc"
	}
	return name
}

func buildDropURLs(port int, token, filename string) []DropURL {
	var out []DropURL
	ifaces, err := net.Interfaces()
	if err == nil {
		for _, iface := range ifaces {
			if (iface.Flags&net.FlagUp) == 0 || (iface.Flags&net.FlagLoopback) != 0 {
				continue
			}
			addrs, addrErr := iface.Addrs()
			if addrErr != nil {
				continue
			}
			for _, addr := range addrs {
				var ip net.IP
				switch v := addr.(type) {
				case *net.IPNet:
					ip = v.IP
				case *net.IPAddr:
					ip = v.IP
				}
				ip4 := ip.To4()
				if ip4 == nil || ip4.IsLoopback() || ip4.IsLinkLocalUnicast() {
					continue
				}
				u := fmt.Sprintf("http://%s:%d/fetch/%s/%s", ip4.String(), port, token, filename)
				out = append(out, DropURL{
					Interface: iface.Name,
					IP:        ip4.String(),
					URL:       u,
					FetchCmd:  fmt.Sprintf(`/tool fetch url="%s" mode=http dst-path=%s`, u, filename),
				})
			}
		}
	}
	sort.Slice(out, func(i, j int) bool {
		// Prioritize private RFC1918 LAN addresses first.
		pi := isPrivateLANIP(out[i].IP)
		pj := isPrivateLANIP(out[j].IP)
		if pi != pj {
			return pi
		}
		return out[i].Interface < out[j].Interface
	})
	if len(out) == 0 {
		u := fmt.Sprintf("http://HOST_IP:%d/fetch/%s/%s", port, token, filename)
		out = append(out, DropURL{
			Interface: "manual",
			IP:        "HOST_IP",
			URL:       u,
			FetchCmd:  fmt.Sprintf(`/tool fetch url="%s" mode=http dst-path=%s`, u, filename),
		})
	}
	return out
}

func isPrivateLANIP(raw string) bool {
	ip := net.ParseIP(raw)
	return ip != nil && ip.IsPrivate()
}
