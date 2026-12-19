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
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const (
	profileCipherAES256GCM = "aes-256-gcm-pbkdf2-sha256"
	profileKDFSaltBytes    = 16
	profileKDFKeyBytes     = 32
	profileKDFIters        = 210000
	profileKDFMinIters     = 10000
	profileKDFMaxIters     = 2000000
	profileGCMNonceBytes   = 12
)

// ErrProfileNotFound is returned when a requested profile name does not exist.
var ErrProfileNotFound = errors.New("未找到配置档案")

// ErrProfilePasswordRequired is returned when loading an encrypted profile with an empty password.
var ErrProfilePasswordRequired = errors.New("该档案已加密，请输入解密密码")

// ErrProfileDecryptFailed is returned when the supplied password cannot decrypt an encrypted profile.
var ErrProfileDecryptFailed = errors.New("密码错误或档案已损坏")

type profileFilePayload struct {
	Profiles []SetupProfile `json:"profiles"`
}

func redactSetupSecrets(cfg SetupConfig) SetupConfig {
	cfg.PPPoEPassword = ""
	cfg.AdminUserPassword = ""
	cfg.EmailPassword = ""
	cfg.BackupPassword = ""
	cfg.CFDDNSToken = ""
	return cfg
}

func profileAAD(name string) []byte {
	return []byte("ros-profile-v1:" + name)
}

func encryptSetupConfig(name, password string, cfg SetupConfig) (saltB64 string, iters int, nonceB64 string, ciphertextB64 string, err error) {
	plain, err := json.Marshal(cfg)
	if err != nil {
		return "", 0, "", "", fmt.Errorf("序列化配置失败: %w", err)
	}
	salt := make([]byte, profileKDFSaltBytes)
	if _, err := rand.Read(salt); err != nil {
		return "", 0, "", "", fmt.Errorf("生成随机盐失败: %w", err)
	}
	key, err := pbkdf2.Key(sha256.New, password, salt, profileKDFIters, profileKDFKeyBytes)
	if err != nil {
		return "", 0, "", "", fmt.Errorf("派生密钥失败: %w", err)
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", 0, "", "", fmt.Errorf("初始化加密器失败: %w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", 0, "", "", fmt.Errorf("初始化 GCM 失败: %w", err)
	}
	nonce := make([]byte, profileGCMNonceBytes)
	if _, err := rand.Read(nonce); err != nil {
		return "", 0, "", "", fmt.Errorf("生成随机 nonce 失败: %w", err)
	}
	ct := gcm.Seal(nil, nonce, plain, profileAAD(name))
	return base64.StdEncoding.EncodeToString(salt),
		profileKDFIters,
		base64.StdEncoding.EncodeToString(nonce),
		base64.StdEncoding.EncodeToString(ct),
		nil
}

func decryptSetupConfig(entry SetupProfile, password string) (SetupConfig, error) {
	if entry.Cipher != profileCipherAES256GCM {
		return SetupConfig{}, fmt.Errorf("不支持的档案加密格式: %q", entry.Cipher)
	}
	if entry.KDFIters < profileKDFMinIters || entry.KDFIters > profileKDFMaxIters {
		return SetupConfig{}, fmt.Errorf("%w: 无效的 KDF 迭代次数", ErrProfileDecryptFailed)
	}
	salt, err := base64.StdEncoding.DecodeString(entry.KDFSalt)
	if err != nil || len(salt) < 8 {
		return SetupConfig{}, fmt.Errorf("%w: 无效的盐值", ErrProfileDecryptFailed)
	}
	nonce, err := base64.StdEncoding.DecodeString(entry.Nonce)
	if err != nil || len(nonce) != profileGCMNonceBytes {
		return SetupConfig{}, fmt.Errorf("%w: 无效的 nonce", ErrProfileDecryptFailed)
	}
	ct, err := base64.StdEncoding.DecodeString(entry.Ciphertext)
	if err != nil || len(ct) == 0 {
		return SetupConfig{}, fmt.Errorf("%w: 无效的密文", ErrProfileDecryptFailed)
	}
	key, err := pbkdf2.Key(sha256.New, password, salt, entry.KDFIters, profileKDFKeyBytes)
	if err != nil {
		return SetupConfig{}, fmt.Errorf("派生密钥失败: %w", err)
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return SetupConfig{}, fmt.Errorf("初始化解密器失败: %w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return SetupConfig{}, fmt.Errorf("初始化 GCM 失败: %w", err)
	}
	plain, err := gcm.Open(nil, nonce, ct, profileAAD(entry.Name))
	if err != nil {
		return SetupConfig{}, ErrProfileDecryptFailed
	}
	var cfg SetupConfig
	if err := json.Unmarshal(plain, &cfg); err != nil {
		return SetupConfig{}, fmt.Errorf("%w: 解密结果解析失败", ErrProfileDecryptFailed)
	}
	return cfg, nil
}

func (s *Service) profilesFilePath() string {
	return s.Paths.ROSProfilesFile
}

// ListProfiles returns all saved ros-setup profiles sorted by name.
// For encrypted profiles, ciphertext fields remain opaque and Setup is empty.
func (s *Service) ListProfiles() ([]SetupProfile, error) {
	p := s.profilesFilePath()
	raw, err := os.ReadFile(p)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return []SetupProfile{}, nil
		}
		return nil, fmt.Errorf("读取配置档案 %s 失败: %w", p, err)
	}
	var payload profileFilePayload
	if err := json.Unmarshal(raw, &payload); err != nil {
		return nil, fmt.Errorf("解析配置档案 %s 失败: %w", p, err)
	}
	if payload.Profiles == nil {
		return []SetupProfile{}, nil
	}
	for i := range payload.Profiles {
		if payload.Profiles[i].SubnetHint == "" && !payload.Profiles[i].Encrypted {
			payload.Profiles[i].SubnetHint = strings.TrimSpace(payload.Profiles[i].Setup.Subnet)
		}
	}
	sort.Slice(payload.Profiles, func(i, j int) bool {
		return strings.ToLower(payload.Profiles[i].Name) < strings.ToLower(payload.Profiles[j].Name)
	})
	return payload.Profiles, nil
}

// SaveProfile creates or overwrites a named ros-setup profile.
// When req.Password is non-empty, all fields (including secrets) are encrypted with AES-256-GCM
// without redaction. When req.Password is empty, secret fields are redacted before saving.
func (s *Service) SaveProfile(req SaveSetupProfileRequest) ([]SetupProfile, error) {
	name := strings.TrimSpace(req.Name)
	if name == "" {
		return nil, fmt.Errorf("档案名称不能为空")
	}
	if strings.ContainsAny(name, "\r\n/\\") {
		return nil, fmt.Errorf("档案名称不能包含换行或斜杠")
	}

	profiles, err := s.ListProfiles()
	if err != nil {
		return nil, err
	}

	now := time.Now().Format(time.RFC3339)
	subnetHint := strings.TrimSpace(req.Setup.Subnet)
	var entry SetupProfile

	if req.Password != "" {
		saltB64, iters, nonceB64, ctB64, err := encryptSetupConfig(name, req.Password, req.Setup)
		if err != nil {
			return nil, err
		}
		entry = SetupProfile{
			Name:           name,
			UpdatedAt:      now,
			IncludeSecrets: true,
			Encrypted:      true,
			Cipher:         profileCipherAES256GCM,
			KDFSalt:        saltB64,
			KDFIters:       iters,
			Nonce:          nonceB64,
			Ciphertext:     ctB64,
			SubnetHint:     subnetHint,
		}
	} else {
		cfg := redactSetupSecrets(req.Setup)
		entry = SetupProfile{
			Name:           name,
			UpdatedAt:      now,
			IncludeSecrets: false,
			Encrypted:      false,
			SubnetHint:     subnetHint,
			Setup:          cfg,
		}
	}

	replaced := false
	for i := range profiles {
		if profiles[i].Name == name {
			profiles[i] = entry
			replaced = true
			break
		}
	}
	if !replaced {
		profiles = append(profiles, entry)
	}

	if err := s.writeProfiles(profiles); err != nil {
		return nil, err
	}
	sort.Slice(profiles, func(i, j int) bool {
		return strings.ToLower(profiles[i].Name) < strings.ToLower(profiles[j].Name)
	})
	return profiles, nil
}

// UnlockProfile returns a profile with its decrypted SetupConfig populated.
// Unencrypted profiles are returned directly without requiring a password.
func (s *Service) UnlockProfile(name, password string) (*SetupProfile, error) {
	target := strings.TrimSpace(name)
	if target == "" {
		return nil, fmt.Errorf("档案名称不能为空")
	}
	profiles, err := s.ListProfiles()
	if err != nil {
		return nil, err
	}
	for _, item := range profiles {
		if item.Name != target {
			continue
		}
		if !item.Encrypted {
			cp := item
			return &cp, nil
		}
		if password == "" {
			return nil, ErrProfilePasswordRequired
		}
		cfg, err := decryptSetupConfig(item, password)
		if err != nil {
			return nil, err
		}
		return &SetupProfile{
			Name:           item.Name,
			UpdatedAt:      item.UpdatedAt,
			IncludeSecrets: item.IncludeSecrets,
			Encrypted:      true,
			SubnetHint:     item.SubnetHint,
			Setup:          cfg,
		}, nil
	}
	return nil, fmt.Errorf("%w: %q", ErrProfileNotFound, target)
}

// DeleteProfile removes a saved ros-setup profile by exact name.
func (s *Service) DeleteProfile(name string) ([]SetupProfile, error) {
	target := strings.TrimSpace(name)
	if target == "" {
		return nil, fmt.Errorf("档案名称不能为空")
	}
	profiles, err := s.ListProfiles()
	if err != nil {
		return nil, err
	}
	next := make([]SetupProfile, 0, len(profiles))
	found := false
	for _, item := range profiles {
		if item.Name == target {
			found = true
			continue
		}
		next = append(next, item)
	}
	if !found {
		return nil, fmt.Errorf("%w: %q", ErrProfileNotFound, target)
	}
	if err := s.writeProfiles(next); err != nil {
		return nil, err
	}
	return next, nil
}

func (s *Service) writeProfiles(profiles []SetupProfile) error {
	p := s.profilesFilePath()
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		return fmt.Errorf("创建档案目录失败: %w", err)
	}
	data, err := json.MarshalIndent(profileFilePayload{Profiles: profiles}, "", "  ")
	if err != nil {
		return fmt.Errorf("序列化档案失败: %w", err)
	}
	data = append(data, '\n')
	tmp := p + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return fmt.Errorf("写入档案临时文件失败: %w", err)
	}
	if err := os.Rename(tmp, p); err != nil {
		_ = os.Remove(tmp)
		return fmt.Errorf("保存档案失败: %w", err)
	}
	return nil
}
