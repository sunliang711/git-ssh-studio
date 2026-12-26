package ros

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"git-ssh-studio/internal/paths"
	"git-ssh-studio/internal/safefs"
)

func encryptLegacyRawSetupForTest(name, password string, cfg SetupConfig) (string, int, string, string, error) {
	plain, err := json.Marshal(cfg)
	if err != nil {
		return "", 0, "", "", err
	}
	salt := make([]byte, profileKDFSaltBytes)
	if _, err := rand.Read(salt); err != nil {
		return "", 0, "", "", err
	}
	key, err := pbkdf2.Key(sha256.New, password, salt, profileKDFIters, profileKDFKeyBytes)
	if err != nil {
		return "", 0, "", "", err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", 0, "", "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", 0, "", "", err
	}
	nonce := make([]byte, profileGCMNonceBytes)
	if _, err := rand.Read(nonce); err != nil {
		return "", 0, "", "", err
	}
	ct := gcm.Seal(nil, nonce, plain, profileAAD(name))
	return base64.StdEncoding.EncodeToString(salt),
		profileKDFIters,
		base64.StdEncoding.EncodeToString(nonce),
		base64.StdEncoding.EncodeToString(ct),
		nil
}

func newTestROSService(t *testing.T) *Service {
	t.Helper()
	tmp := t.TempDir()
	p, err := paths.Discover(tmp)
	if err != nil {
		t.Fatalf("Discover failed: %v", err)
	}
	sfs := &safefs.Manager{BackupDir: p.BackupDir, IsSensitivePath: p.IsSensitivePath}
	return &Service{Paths: p, SafeFS: sfs}
}

func TestProfileEncryptedAndRedactedRoundTrip(t *testing.T) {
	svc := newTestROSService(t)

	fullCfg := SetupConfig{
		Subnet:            "10.1.1.0/24",
		PPPoEUser:         "dial-user",
		PPPoEPassword:     "pppoe-secret-111",
		AdminUser:         "ops",
		AdminUserPassword: "admin-secret-222",
		EmailPassword:     "email-secret-333",
		BackupPassword:    "backup-secret-444",
		CFDDNSToken:       "cf-token-secret-555",
	}
	secrets := []string{
		fullCfg.PPPoEPassword,
		fullCfg.AdminUserPassword,
		fullCfg.EmailPassword,
		fullCfg.BackupPassword,
		fullCfg.CFDDNSToken,
	}

	// 1. Save without password -> redacted plaintext.
	if _, err := svc.SaveProfile(SaveSetupProfileRequest{
		Name:  "plain",
		Setup: fullCfg,
	}); err != nil {
		t.Fatalf("SaveProfile plain failed: %v", err)
	}

	// 2. Save with password -> AES-256-GCM encrypted, NO secrets redacted.
	list, err := svc.SaveProfile(SaveSetupProfileRequest{
		Name:     "vault",
		Password: "MyStrongArchivePassword!1",
		Setup:    fullCfg,
	})
	if err != nil {
		t.Fatalf("SaveProfile encrypted failed: %v", err)
	}
	if len(list) != 2 {
		t.Fatalf("expected 2 profiles, got %d", len(list))
	}

	rawBytes, err := os.ReadFile(svc.Paths.ROSProfilesFile)
	if err != nil {
		t.Fatalf("read profiles file failed: %v", err)
	}
	raw := string(rawBytes)
	for _, secret := range secrets {
		if strings.Contains(raw, secret) {
			t.Fatalf("profiles file leaked plaintext secret %q:\n%s", secret, raw)
		}
	}

	// Check raw JSON omits setup on encrypted entry and redacts all 5 secrets on plain entry.
	var parsed struct {
		Profiles []map[string]any `json:"profiles"`
	}
	if err := json.Unmarshal(rawBytes, &parsed); err != nil {
		t.Fatalf("unmarshal profiles json failed: %v", err)
	}
	for _, item := range parsed.Profiles {
		switch item["name"] {
		case "vault":
			if item["encrypted"] != true {
				t.Fatalf("expected vault encrypted=true, got %+v", item)
			}
			if _, hasSetup := item["setup"]; hasSetup {
				t.Fatalf("expected encrypted vault entry to omit setup on disk, got %+v", item["setup"])
			}
			if item["subnet_hint"] != "10.1.1.0/24" {
				t.Fatalf("expected subnet_hint on vault, got %+v", item["subnet_hint"])
			}
		case "plain":
			if item["encrypted"] == true {
				t.Fatalf("expected plain encrypted=false, got %+v", item)
			}
			setupMap, _ := item["setup"].(map[string]any)
			for _, k := range []string{"pppoe_password", "admin_user_password", "email_password", "backup_password", "cf_ddns_token"} {
				if v, _ := setupMap[k].(string); v != "" {
					t.Fatalf("expected plain %s redacted, got %q", k, v)
				}
			}
		}
	}

	// 3. Unlock plain profile without password succeeds.
	unlockedPlain, err := svc.UnlockProfile("plain", "")
	if err != nil {
		t.Fatalf("UnlockProfile plain failed: %v", err)
	}
	if unlockedPlain.Setup.AdminUserPassword != "" || unlockedPlain.Setup.PPPoEUser != "dial-user" {
		t.Fatalf("unexpected plain unlocked profile: %+v", unlockedPlain)
	}

	// 4. Unlock encrypted profile with empty password fails.
	if _, err := svc.UnlockProfile("vault", ""); !errors.Is(err, ErrProfilePasswordRequired) {
		t.Fatalf("expected ErrProfilePasswordRequired, got %v", err)
	}

	// 5. Unlock encrypted profile with wrong password fails.
	if _, err := svc.UnlockProfile("vault", "wrong-password"); !errors.Is(err, ErrProfileDecryptFailed) {
		t.Fatalf("expected ErrProfileDecryptFailed, got %v", err)
	}

	// 6. Unlock encrypted profile with correct password restores all 5 secrets.
	unlocked, err := svc.UnlockProfile("vault", "MyStrongArchivePassword!1")
	if err != nil {
		t.Fatalf("UnlockProfile vault failed: %v", err)
	}
	if unlocked.Setup.PPPoEPassword != fullCfg.PPPoEPassword ||
		unlocked.Setup.AdminUserPassword != fullCfg.AdminUserPassword ||
		unlocked.Setup.EmailPassword != fullCfg.EmailPassword ||
		unlocked.Setup.BackupPassword != fullCfg.BackupPassword ||
		unlocked.Setup.CFDDNSToken != fullCfg.CFDDNSToken {
		t.Fatalf("unlocked secrets mismatch: %+v", unlocked.Setup)
	}

	// 7. Unknown profile returns ErrProfileNotFound.
	if _, err := svc.UnlockProfile("missing", "pw"); !errors.Is(err, ErrProfileNotFound) {
		t.Fatalf("expected ErrProfileNotFound, got %v", err)
	}

	// 8. Swapping ciphertext to another profile name fails AAD check.
	profiles, err := svc.ListProfiles()
	if err != nil {
		t.Fatalf("ListProfiles failed: %v", err)
	}
	for i := range profiles {
		if profiles[i].Name == "vault" {
			profiles[i].Name = "vault-renamed"
		}
	}
	if err := svc.writeProfiles(profiles); err != nil {
		t.Fatalf("writeProfiles failed: %v", err)
	}
	if _, err := svc.UnlockProfile("vault-renamed", "MyStrongArchivePassword!1"); !errors.Is(err, ErrProfileDecryptFailed) {
		t.Fatalf("expected ErrProfileDecryptFailed after AAD mismatch, got %v", err)
	}
}

func TestProfileLegacyUnencryptedCompatibility(t *testing.T) {
	svc := newTestROSService(t)
	legacy := `{
  "profiles": [
    {
      "name": "legacy-home",
      "updated_at": "2026-12-01T00:00:00Z",
      "include_secrets": true,
      "setup": {
        "subnet": "192.168.88.0/24",
        "admin_user_password": "legacy-password"
      }
    }
  ]
}`
	if err := os.MkdirAll(filepath.Dir(svc.Paths.ROSProfilesFile), 0o700); err != nil {
		t.Fatalf("mkdir profiles dir failed: %v", err)
	}
	if err := os.WriteFile(svc.Paths.ROSProfilesFile, []byte(legacy), 0o600); err != nil {
		t.Fatalf("write legacy profiles failed: %v", err)
	}
	list, err := svc.ListProfiles()
	if err != nil {
		t.Fatalf("ListProfiles legacy failed: %v", err)
	}
	if len(list) != 1 || list[0].Encrypted || list[0].SubnetHint != "192.168.88.0/24" || list[0].Setup.AdminUserPassword != "legacy-password" {
		t.Fatalf("unexpected legacy profile: %+v", list)
	}
}

func TestProfileWorkDirAndMigration(t *testing.T) {
	svc := newTestROSService(t)

	// 1. Default state points to ~/.local/state/gsctl.
	initial, err := svc.ProfileState()
	if err != nil {
		t.Fatalf("ProfileState failed: %v", err)
	}
	if initial.IsCustomWorkDir || initial.DisplayWorkDir != "~/.local/state/gsctl" {
		t.Fatalf("unexpected default work dir state: %+v", initial)
	}

	// Save a profile in default dir first.
	if _, err := svc.SaveProfile(SaveSetupProfileRequest{
		Name:  "default-box",
		Setup: SetupConfig{Subnet: "10.1.1.0/24"},
	}); err != nil {
		t.Fatalf("SaveProfile in default dir failed: %v", err)
	}

	// 2. Switch to custom ~/Dropbox/ros-setup with MigrateExisting=true.
	switched, err := svc.SetProfileWorkDir(SetProfileWorkDirRequest{
		WorkDir:         "~/Dropbox/ros-setup",
		MigrateExisting: true,
	})
	if err != nil {
		t.Fatalf("SetProfileWorkDir migrate failed: %v", err)
	}
	if !switched.IsCustomWorkDir || switched.DisplayWorkDir != "~/Dropbox/ros-setup" {
		t.Fatalf("unexpected switched work dir state: %+v", switched)
	}
	if len(switched.Profiles) != 1 || switched.Profiles[0].Name != "default-box" {
		t.Fatalf("expected migrated profile in custom dir, got %+v", switched.Profiles)
	}

	customFile := filepath.Join(svc.Paths.HomeDir, "Dropbox", "ros-setup", "ros-profiles.json")
	if _, err := os.Stat(customFile); err != nil {
		t.Fatalf("expected custom profiles file %s: %v", customFile, err)
	}

	// Save a new profile into custom dir only.
	if _, err := svc.SaveProfile(SaveSetupProfileRequest{
		Name:  "dropbox-box",
		Setup: SetupConfig{Subnet: "10.2.0.0/16"},
	}); err != nil {
		t.Fatalf("SaveProfile in custom dir failed: %v", err)
	}

	// 3. Resetting back to default loads default dir profiles (without dropbox-box).
	restored, err := svc.SetProfileWorkDir(SetProfileWorkDirRequest{WorkDir: ""})
	if err != nil {
		t.Fatalf("reset work dir failed: %v", err)
	}
	if restored.IsCustomWorkDir {
		t.Fatalf("expected IsCustomWorkDir=false after reset")
	}
	if len(restored.Profiles) != 1 || restored.Profiles[0].Name != "default-box" {
		t.Fatalf("expected default dir to keep only default-box, got %+v", restored.Profiles)
	}

	// 4. Attempting MigrateExisting=true onto a dir that already has ros-profiles.json refuses overwrite.
	if _, err := svc.SetProfileWorkDir(SetProfileWorkDirRequest{
		WorkDir:         "~/Dropbox/ros-setup",
		MigrateExisting: true,
	}); err == nil {
		t.Fatal("expected error refusing to overwrite existing ros-profiles.json in target dir")
	}

	// Switching without MigrateExisting loads existing profiles from target dir.
	reloaded, err := svc.SetProfileWorkDir(SetProfileWorkDirRequest{
		WorkDir:         "~/Dropbox/ros-setup",
		MigrateExisting: false,
	})
	if err != nil {
		t.Fatalf("switch without migrate failed: %v", err)
	}
	if len(reloaded.Profiles) != 2 {
		t.Fatalf("expected 2 profiles from Dropbox dir, got %d", len(reloaded.Profiles))
	}

	// 5. Reject invalid relative or non-dir paths.
	if _, err := svc.SetProfileWorkDir(SetProfileWorkDirRequest{WorkDir: "relative/path"}); err == nil {
		t.Fatal("expected error for relative work dir")
	}
	notDir := filepath.Join(svc.Paths.HomeDir, "regular-file")
	if err := os.WriteFile(notDir, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.SetProfileWorkDir(SetProfileWorkDirRequest{WorkDir: notDir}); err == nil {
		t.Fatal("expected error when work dir is a regular file")
	}

	// 6. Symlink preservation when ros-profiles.json is symlinked.
	symDir := filepath.Join(svc.Paths.HomeDir, "sym-work")
	realTarget := filepath.Join(svc.Paths.HomeDir, "real-profiles.json")
	if err := os.MkdirAll(symDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(realTarget, []byte(`{"profiles":[]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	symLink := filepath.Join(symDir, "ros-profiles.json")
	if err := os.Symlink(realTarget, symLink); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.SetProfileWorkDir(SetProfileWorkDirRequest{WorkDir: symDir}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.SaveProfile(SaveSetupProfileRequest{
		Name:  "sym-box",
		Setup: SetupConfig{Subnet: "10.3.0.0/24"},
	}); err != nil {
		t.Fatal(err)
	}
	linfo, err := os.Lstat(symLink)
	if err != nil || linfo.Mode()&os.ModeSymlink == 0 {
		t.Fatalf("expected symlink %s to be preserved, got %v (err=%v)", symLink, linfo, err)
	}
	rawReal, err := os.ReadFile(realTarget)
	if err != nil || !strings.Contains(string(rawReal), "sym-box") {
		t.Fatalf("expected real target %s to receive updated profile, got: %s", realTarget, string(rawReal))
	}
}

func TestRenameAndDeleteProfile(t *testing.T) {
	svc := newTestROSService(t)
	const password = "test-archive-password"
	cfg := SetupConfig{Subnet: "10.1.1.0/24", PPPoEPassword: "pppoe-secret"}
	for _, req := range []SaveSetupProfileRequest{
		{Name: "plain", Setup: cfg},
		{Name: "vault", Password: password, Setup: cfg},
	} {
		if _, err := svc.SaveProfile(req); err != nil {
			t.Fatalf("SaveProfile %s failed: %v", req.Name, err)
		}
	}
	before, err := os.ReadFile(svc.Paths.ROSProfilesFile)
	if err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct {
		label string
		req   RenameSetupProfileRequest
		want  error // nil means any error
	}{
		{"unknown profile", RenameSetupProfileRequest{Name: "missing", NewName: "x"}, ErrProfileNotFound},
		{"name taken", RenameSetupProfileRequest{Name: "plain", NewName: "vault"}, ErrProfileExists},
		{"encrypted without password", RenameSetupProfileRequest{Name: "vault", NewName: "x"}, ErrProfilePasswordRequired},
		{"encrypted with wrong password", RenameSetupProfileRequest{Name: "vault", NewName: "x", Password: "wrong"}, ErrProfileDecryptFailed},
		{"empty name", RenameSetupProfileRequest{Name: "plain", NewName: "  "}, nil},
		{"slash in name", RenameSetupProfileRequest{Name: "plain", NewName: "a/b"}, nil},
	} {
		_, err := svc.RenameProfile(tc.req)
		if err == nil || (tc.want != nil && !errors.Is(err, tc.want)) {
			t.Fatalf("%s: expected error %v, got %v", tc.label, tc.want, err)
		}
	}
	after, err := os.ReadFile(svc.Paths.ROSProfilesFile)
	if err != nil {
		t.Fatal(err)
	}
	if string(before) != string(after) {
		t.Fatal("rejected renames must not modify the profiles file")
	}

	if _, err := svc.RenameProfile(RenameSetupProfileRequest{Name: "plain", NewName: " office "}); err != nil {
		t.Fatalf("rename plain failed: %v", err)
	}
	list, err := svc.RenameProfile(RenameSetupProfileRequest{Name: "vault", NewName: "home", Password: password})
	if err != nil {
		t.Fatalf("rename encrypted failed: %v", err)
	}
	if len(list) != 2 || list[0].Name != "home" || list[1].Name != "office" {
		t.Fatalf("unexpected profiles after rename: %+v", list)
	}
	unlocked, err := svc.UnlockProfile("home", password)
	if err != nil {
		t.Fatalf("unlock renamed profile failed: %v", err)
	}
	if unlocked.Setup.PPPoEPassword != cfg.PPPoEPassword {
		t.Fatal("renamed encrypted profile lost its secrets")
	}

	// Encrypted profiles can be deleted without knowing the password.
	left, err := svc.DeleteProfile("home")
	if err != nil {
		t.Fatalf("DeleteProfile failed: %v", err)
	}
	if len(left) != 1 || left[0].Name != "office" {
		t.Fatalf("unexpected profiles after delete: %+v", left)
	}
}

func TestUnifiedProfileWithPortMappingAndLegacyEncryptedCompat(t *testing.T) {
	svc := newTestROSService(t)
	pm := PortMappingConfig{
		Gateway:     "10.1.1.1",
		Subnet:      "10.1.1.0/24",
		Bridge:      "br-lan",
		WAN:         "pppoe-out1",
		DynWanTag:   "pm-dnat",
		HairpinTag:  "pm-hairpin",
		AddressList: "pub_ip",
		Mappings: []PortMapping{
			{
				Protocol:    "tcp",
				DstPort:     "8443",
				ToAddresses: "10.1.1.20",
				ToPorts:     "443",
				Comment:     "nas",
			},
			{
				Protocol: "tcp", // blank row should be stripped
			},
		},
	}

	// 1. Save plaintext profile with PortMapping only (SubnetHint falls back to pm.Subnet).
	list, err := svc.SaveProfile(SaveSetupProfileRequest{
		Name:        "pm-only",
		PortMapping: pm,
	})
	if err != nil {
		t.Fatalf("SaveProfile pm-only failed: %v", err)
	}
	if len(list) != 1 || list[0].SubnetHint != "10.1.1.0/24" || list[0].PortMappingCount != 1 {
		t.Fatalf("unexpected pm-only metadata: %+v", list)
	}
	if len(list[0].PortMapping.Mappings) != 1 || list[0].PortMapping.Mappings[0].DstPort != "8443" {
		t.Fatalf("unexpected saved port_mapping: %+v", list[0].PortMapping)
	}

	// 2. Save encrypted unified profile (Setup + PortMapping) and rename it.
	const pw = "UnifiedSecret!9"
	list, err = svc.SaveProfile(SaveSetupProfileRequest{
		Name:        "unified",
		Password:    pw,
		Setup:       SetupConfig{Subnet: "10.2.0.0/24", AdminUserPassword: "adm"},
		PortMapping: pm,
	})
	if err != nil {
		t.Fatalf("SaveProfile unified failed: %v", err)
	}
	var unifiedMeta SetupProfile
	for _, p := range list {
		if p.Name == "unified" {
			unifiedMeta = p
		}
	}
	if !unifiedMeta.Encrypted || unifiedMeta.PortMappingCount != 1 || len(unifiedMeta.PortMapping.Mappings) != 0 {
		t.Fatalf("encrypted profile should expose count only and omit disk mappings: %+v", unifiedMeta)
	}

	if _, err := svc.RenameProfile(RenameSetupProfileRequest{
		Name:     "unified",
		NewName:  "unified-v2",
		Password: pw,
	}); err != nil {
		t.Fatalf("RenameProfile unified failed: %v", err)
	}
	unlocked, err := svc.UnlockProfile("unified-v2", pw)
	if err != nil {
		t.Fatalf("UnlockProfile unified-v2 failed: %v", err)
	}
	if unlocked.Setup.AdminUserPassword != "adm" || len(unlocked.PortMapping.Mappings) != 1 || unlocked.PortMapping.Mappings[0].ToAddresses != "10.1.1.20" {
		t.Fatalf("unlocked unified profile mismatch: %+v", unlocked)
	}

	// 3. Legacy encrypted format (raw SetupConfig JSON inside ciphertext without "setup" wrapper) still decrypts cleanly.
	profiles, err := svc.ListProfiles()
	if err != nil {
		t.Fatal(err)
	}
	plainLegacy, err := json.Marshal(SetupConfig{Subnet: "192.168.10.0/24", PPPoEPassword: "old-pppoe-password"})
	if err != nil {
		t.Fatal(err)
	}
	_ = plainLegacy
	// Use a dedicated encrypted entry constructed directly via encryptProfilePayload vs legacy raw SetupConfig.
	saltB64, iters, nonceB64, ctB64, err := encryptLegacyRawSetupForTest("legacy-enc", pw, SetupConfig{
		Subnet:        "192.168.10.0/24",
		PPPoEPassword: "old-pppoe-password",
	})
	if err != nil {
		t.Fatal(err)
	}
	profiles = append(profiles, SetupProfile{
		Name:           "legacy-enc",
		UpdatedAt:      "2026-12-01T00:00:00Z",
		IncludeSecrets: true,
		Encrypted:      true,
		Cipher:         profileCipherAES256GCM,
		KDFSalt:        saltB64,
		KDFIters:       iters,
		Nonce:          nonceB64,
		Ciphertext:     ctB64,
		SubnetHint:     "192.168.10.0/24",
	})
	if err := svc.writeProfiles(profiles); err != nil {
		t.Fatal(err)
	}
	legacyUnlocked, err := svc.UnlockProfile("legacy-enc", pw)
	if err != nil {
		t.Fatalf("UnlockProfile legacy-enc failed: %v", err)
	}
	if legacyUnlocked.Setup.PPPoEPassword != "old-pppoe-password" || len(legacyUnlocked.PortMapping.Mappings) != 0 {
		t.Fatalf("legacy encrypted profile mismatch: %+v", legacyUnlocked)
	}
}
