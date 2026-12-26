package paths

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestBrowseDirectoriesAndCreateSubdirectory(t *testing.T) {
	home := t.TempDir()
	p, err := Discover(home)
	if err != nil {
		t.Fatalf("Discover failed: %v", err)
	}

	dropboxDir := filepath.Join(home, "Dropbox", "ros-setup")
	if err := os.MkdirAll(dropboxDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dropboxDir, "ros-profiles.json"), []byte(`{"profiles":[]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(home, ".hidden"), 0o700); err != nil {
		t.Fatal(err)
	}

	// 1. Default browse hides dotfiles and includes Dropbox shortcut.
	res, err := p.BrowseDirectories("~", false)
	if err != nil {
		t.Fatalf("BrowseDirectories failed: %v", err)
	}
	if res.DisplayDir != "~" {
		t.Fatalf("expected DisplayDir=~, got %q", res.DisplayDir)
	}
	for _, e := range res.Entries {
		if e.Name == ".hidden" {
			t.Fatalf("did not expect hidden folder when showHidden=false")
		}
	}
	hasDropbox := slices.ContainsFunc(res.Entries, func(e DirEntry) bool { return e.Name == "Dropbox" })
	if !hasDropbox {
		t.Fatalf("expected Dropbox entry in %+v", res.Entries)
	}

	// 2. Show hidden includes .hidden; browsing ~/Dropbox marks ros-setup HasProfilesFile=true.
	resHidden, err := p.BrowseDirectories("~", true)
	if err != nil {
		t.Fatalf("BrowseDirectories(showHidden) failed: %v", err)
	}
	if !slices.ContainsFunc(resHidden.Entries, func(e DirEntry) bool { return e.Name == ".hidden" }) {
		t.Fatalf("expected .hidden when showHidden=true")
	}

	resDB, err := p.BrowseDirectories("~/Dropbox", false)
	if err != nil {
		t.Fatalf("BrowseDirectories(~/Dropbox) failed: %v", err)
	}
	if !slices.ContainsFunc(resDB.Entries, func(e DirEntry) bool { return e.Name == "ros-setup" && e.HasProfilesFile }) {
		t.Fatalf("expected ros-setup with HasProfilesFile=true in %+v", resDB.Entries)
	}

	// 3. Non-existent subfolder walks up to existing ancestor.
	resMissing, err := p.BrowseDirectories("~/Dropbox/not-created-yet", false)
	if err != nil {
		t.Fatalf("BrowseDirectories(ancestor fallback) failed: %v", err)
	}
	if resMissing.DisplayDir != "~/Dropbox" {
		t.Fatalf("expected fallback to ~/Dropbox, got %q", resMissing.DisplayDir)
	}

	// 4. CreateSubdirectory creates child folder and rejects traversal names.
	created, err := p.CreateSubdirectory("~/Dropbox", "lab-profiles")
	if err != nil {
		t.Fatalf("CreateSubdirectory failed: %v", err)
	}
	if created.DisplayPath != "~/Dropbox/lab-profiles" {
		t.Fatalf("unexpected created DisplayPath: %q", created.DisplayPath)
	}
	for _, bad := range []string{"", ".", "..", "a/b", `a\b`} {
		if _, err := p.CreateSubdirectory("~/Dropbox", bad); err == nil {
			t.Fatalf("expected error for invalid subdir name %q", bad)
		}
	}
}

func TestBrowseEntriesWithFiles(t *testing.T) {
	home := t.TempDir()
	p, err := Discover(home)
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(home, "Dropbox", "git")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	for name, content := range map[string]string{
		"common.gitconfig": "[pull]\n\trebase = true\n",
		".DS_Store":        "junk",
		"id_ed25519":       "secret",
	} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
	}

	res, err := p.BrowseEntries("~/Dropbox/git", true, true)
	if err != nil {
		t.Fatalf("BrowseEntries failed: %v", err)
	}
	if len(res.Files) != 1 || res.Files[0].Name != "common.gitconfig" {
		t.Fatalf("expected only common.gitconfig, got %+v", res.Files)
	}
}
