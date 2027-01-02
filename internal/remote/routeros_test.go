package remote

import "testing"

func TestParseRouterOSResource(t *testing.T) {
	sample := `                   uptime: 21h45m14s
                  version: 7.25.3
               build-time: 2026-12-07 12:09:26
          minimum-version: 6.45.3
              free-memory: 932.6MiB
             total-memory: 1024.0MiB
                      cpu: ARM
                cpu-count: 4
           free-hdd-space: 421.7MiB
          total-hdd-space: 512.0MiB
        architecture-name: arm
               board-name: RB450Gx4
                 platform: MikroTik
`
	res, ok := ParseRouterOSResource(sample)
	if !ok {
		t.Fatal("expected RouterOS output to parse")
	}
	if res.DisplayOS() != "MikroTik RouterOS 7.25.3 (RB450Gx4)" {
		t.Fatalf("unexpected DisplayOS: %q", res.DisplayOS())
	}
	if res.Arch != "arm" || res.CPUs == nil || *res.CPUs != 4 {
		t.Fatalf("unexpected arch/cpus: %+v", res)
	}
	if res.UptimeSeconds == nil || *res.UptimeSeconds != 21*3600+45*60+14 {
		t.Fatalf("unexpected uptime: %v", res.UptimeSeconds)
	}
	if res.MemoryTotal == nil || *res.MemoryTotal != 1024*1024*1024 {
		t.Fatalf("unexpected total memory: %v", res.MemoryTotal)
	}
	if res.DiskTotal == nil || *res.DiskTotal != 512*1024*1024 {
		t.Fatalf("unexpected total disk: %v", res.DiskTotal)
	}

	if _, ok := ParseRouterOSResource("bad command name system\n"); ok {
		t.Fatal("unexpected parse success on error line")
	}
}
