package main

import (
	"io"
	"testing"
)

func TestParseServeArgs(t *testing.T) {
	tests := []struct {
		name     string
		args     []string
		wantHost string
		wantAddr string
		wantOpen bool
		wantErr  bool
	}{
		{
			name:     "defaults",
			args:     nil,
			wantHost: "127.0.0.1",
			wantAddr: "127.0.0.1:17890",
		},
		{
			name:     "host wildcard",
			args:     []string{"--host", "0.0.0.0"},
			wantHost: "0.0.0.0",
			wantAddr: "0.0.0.0:17890",
		},
		{
			name:     "host and port and no-open",
			args:     []string{"--host", "192.168.1.50", "--port", "8080", "--no-open"},
			wantHost: "192.168.1.50",
			wantAddr: "192.168.1.50:8080",
			wantOpen: true,
		},
		{
			name:     "ipv6 host",
			args:     []string{"--host", "::1", "--port", "9000"},
			wantHost: "::1",
			wantAddr: "[::1]:9000",
		},
		{
			name:     "bracketed ipv6 host",
			args:     []string{"--host", "[::]"},
			wantHost: "::",
			wantAddr: "[::]:17890",
		},
		{
			name:     "host with port",
			args:     []string{"--host", "0.0.0.0:8080"},
			wantHost: "0.0.0.0",
			wantAddr: "0.0.0.0:8080",
		},
		{
			name:     "listen host and port",
			args:     []string{"--listen", "0.0.0.0:8080"},
			wantHost: "0.0.0.0",
			wantAddr: "0.0.0.0:8080",
		},
		{
			name:     "listen port only",
			args:     []string{"--listen", ":8080"},
			wantHost: "::",
			wantAddr: ":8080",
		},
		{
			name:     "listen host only uses default port",
			args:     []string{"--listen", "10.2.1.50"},
			wantHost: "10.2.1.50",
			wantAddr: "10.2.1.50:17890",
		},
		{
			name:     "listen host only with port flag",
			args:     []string{"--listen", "10.2.1.50", "--port", "18080"},
			wantHost: "10.2.1.50",
			wantAddr: "10.2.1.50:18080",
		},
		{
			name:     "listen ipv6 host and port",
			args:     []string{"--listen", "[::]:8080"},
			wantHost: "::",
			wantAddr: "[::]:8080",
		},
		{
			name:    "listen conflicts with host",
			args:    []string{"--listen", "0.0.0.0:8080", "--host", "127.0.0.1"},
			wantErr: true,
		},
		{
			name:    "listen with port conflicts with port flag",
			args:    []string{"--listen", "0.0.0.0:8080", "--port", "9090"},
			wantErr: true,
		},
		{
			name:    "empty host",
			args:    []string{"--host", "   "},
			wantErr: true,
		},
		{
			name:    "invalid port",
			args:    []string{"--port", "70000"},
			wantErr: true,
		},
		{
			name:    "invalid listen port",
			args:    []string{"--listen", "0.0.0.0:abc"},
			wantErr: true,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, err := parseServeArgs(tc.args, io.Discard)
			if tc.wantErr {
				if err == nil {
					t.Fatalf("expected error, got %+v", got)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if got.listenHost != tc.wantHost || got.addr != tc.wantAddr || got.noOpen != tc.wantOpen {
				t.Fatalf("got %+v, want host=%q addr=%q noOpen=%v", got, tc.wantHost, tc.wantAddr, tc.wantOpen)
			}
		})
	}
}

func TestFormatStartupURLs(t *testing.T) {
	tests := []struct {
		bound       string
		wantListen  string
		wantBrowser string
	}{
		{"127.0.0.1:17890", "http://127.0.0.1:17890", "http://127.0.0.1:17890"},
		{"0.0.0.0:17890", "http://0.0.0.0:17890", "http://127.0.0.1:17890"},
		{"[::]:17890", "http://[::]:17890", "http://[::1]:17890"},
		{"192.168.1.50:8080", "http://192.168.1.50:8080", "http://192.168.1.50:8080"},
	}
	for _, tc := range tests {
		gotListen, gotBrowser := formatStartupURLs(tc.bound)
		if gotListen != tc.wantListen || gotBrowser != tc.wantBrowser {
			t.Fatalf("formatStartupURLs(%q) = (%q, %q), want (%q, %q)", tc.bound, gotListen, gotBrowser, tc.wantListen, tc.wantBrowser)
		}
	}
}
