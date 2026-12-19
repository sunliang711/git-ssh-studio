package ros

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"git-ssh-studio/internal/paths"
	"git-ssh-studio/internal/safefs"
)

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
