package main

import (
	"io"
	"strings"
	"testing"
)

func TestParseServeArgs(t *testing.T) {
	const lan = "只接受本机访问"
	for _, tc := range []struct {
		args    string
		want    serveOptions
		wantErr string
	}{
		{"", serveOptions{addr: "127.0.0.1:17890"}, ""},
		{"--host localhost --port 8080 --no-open", serveOptions{addr: "localhost:8080", noOpen: true}, ""},
		{"--host ::1 --port 9000", serveOptions{addr: "[::1]:9000"}, ""},
		{"--host [::1]", serveOptions{addr: "[::1]:17890"}, ""},
		{"--host 127.0.0.1:8080", serveOptions{addr: "127.0.0.1:8080"}, ""},
		{"--listen 127.0.0.1:0", serveOptions{addr: "127.0.0.1:0"}, ""},
		{"--listen [::1]:8080", serveOptions{addr: "[::1]:8080"}, ""},
		{"--listen localhost --port 18080", serveOptions{addr: "localhost:18080"}, ""},

		{"--host 0.0.0.0", serveOptions{}, lan},
		{"--host [::]", serveOptions{}, lan},
		{"--host 192.168.1.50 --port 8080", serveOptions{}, "ssh -L 8080:127.0.0.1:8080"},
		{"--host macmini.local", serveOptions{}, lan},
		{"--listen :8080", serveOptions{}, lan},
		{"--listen 0.0.0.0:8080", serveOptions{}, "ssh -L 8080:127.0.0.1:8080"},
		{"--listen 10.2.1.50", serveOptions{}, lan},

		{"--listen 127.0.0.1:8080 --host 127.0.0.1", serveOptions{}, "together"},
		{"--listen 127.0.0.1:8080 --port 9090", serveOptions{}, "--port"},
		{"--host=", serveOptions{}, "empty"},
		{"--port 70000", serveOptions{}, "invalid port"},
		{"--listen 127.0.0.1:abc", serveOptions{}, "invalid port"},

		{"--dev-origin http://localhost:5173/", serveOptions{addr: "127.0.0.1:17890", devOrigin: "http://localhost:5173"}, ""},
		{"--dev-origin http://[::1]:5173", serveOptions{addr: "127.0.0.1:17890", devOrigin: "http://[::1]:5173"}, ""},
		{"--dev-origin http://192.168.1.50:5173", serveOptions{}, "本机地址"},
		{"--dev-origin http://localhost.evil.com:5173", serveOptions{}, "本机地址"},
		{"--dev-origin https://localhost:5173", serveOptions{}, "无效"},
		{"--dev-origin localhost:5173", serveOptions{}, "无效"},
		{"--dev-origin http://localhost:5173/app", serveOptions{}, "无效"},
		{"--dev-origin http://user@localhost:5173", serveOptions{}, "无效"},
	} {
		got, err := parseServeArgs(strings.Fields(tc.args), io.Discard)
		if tc.wantErr != "" {
			if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
				t.Errorf("%q: got %+v, %v, want an error with %q", tc.args, got, err, tc.wantErr)
			}
			continue
		}
		if err != nil || got != tc.want {
			t.Errorf("%q: got %+v, %v, want %+v", tc.args, got, err, tc.want)
		}
	}
}
