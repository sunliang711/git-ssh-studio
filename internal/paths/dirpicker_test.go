package paths

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestPickDirectoryOutcomes(t *testing.T) {
	home := t.TempDir()
	p, err := Discover(home)
	if err != nil {
		t.Fatalf("Discover failed: %v", err)
	}
	target := filepath.Join(home, "Dropbox", "ros-setup")
	if err := os.MkdirAll(target, 0o700); err != nil {
		t.Fatal(err)
	}

	// 1. Selected path is normalized & collapsed with ~/
	p.PickDirFunc = func(_ context.Context, startDir, _ string) (string, bool, bool, string) {
		if startDir != filepath.Join(home, "Dropbox") {
			t.Fatalf("expected startDir fallback to existing Dropbox parent, got %q", startDir)
		}
		return target + "/", false, true, ""
	}
	res, err := p.PickDirectory(context.Background(), "~/Dropbox/not-yet", "")
	if err != nil {
		t.Fatalf("PickDirectory failed: %v", err)
	}
	if !res.Supported || res.Canceled || res.Path != target || res.DisplayPath != "~/Dropbox/ros-setup" {
		t.Fatalf("unexpected selected result: %+v", res)
	}

	// 2. Canceled dialog returns Supported=true, Canceled=true.
	p.PickDirFunc = func(_ context.Context, _, _ string) (string, bool, bool, string) {
		return "", true, true, ""
	}
	canceledRes, err := p.PickDirectory(context.Background(), "~", "")
	if err != nil {
		t.Fatalf("PickDirectory(cancel) failed: %v", err)
	}
	if !canceledRes.Supported || !canceledRes.Canceled {
		t.Fatalf("expected canceled result, got %+v", canceledRes)
	}

	// 3. Unsupported host returns Supported=false with fallback reason.
	p.PickDirFunc = func(_ context.Context, _, _ string) (string, bool, bool, string) {
		return "", false, false, "headless"
	}
	fbRes, err := p.PickDirectory(context.Background(), "~", "")
	if err != nil {
		t.Fatalf("PickDirectory(fallback) failed: %v", err)
	}
	if fbRes.Supported || fbRes.FallbackReason != "headless" {
		t.Fatalf("expected fallback result, got %+v", fbRes)
	}
}
