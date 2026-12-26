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

// ErrProfileExists is returned when renaming onto a name that is already taken.
var ErrProfileExists = errors.New("已存在同名配置档案")

// ErrProfilePasswordRequired is returned when opening an encrypted profile with an empty password.
var ErrProfilePasswordRequired = errors.New("该档案已加密，请输入解密密码")

// ErrProfileDecryptFailed is returned when the supplied password cannot decrypt an encrypted profile.
var ErrProfileDecryptFailed = errors.New("密码错误或档案已损坏")

type profileFilePayload struct {
	Profiles []SetupProfile `json:"profiles"`
}

type localSettingsPayload struct {
	ROSWorkDir string `json:"ros_work_dir,omitempty"`
}

func normalizeProfileName(raw string) (string, error) {
	name := strings.TrimSpace(raw)
	if name == "" {
		return "", fmt.Errorf("档案名称不能为空")
	}
	if strings.ContainsAny(name, "\r\n/\\") {
		return "", fmt.Errorf("档案名称不能包含换行或斜杠")
	}
	return name, nil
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

type encryptedProfilePayload struct {
	Setup       SetupConfig       `json:"setup"`
	PortMapping PortMappingConfig `json:"port_mapping,omitzero"`
}

func sanitizePortMappingForProfile(pm PortMappingConfig) PortMappingConfig {
	out := PortMappingConfig{
		Gateway:     strings.TrimSpace(pm.Gateway),
		Subnet:      strings.TrimSpace(pm.Subnet),
		Bridge:      strings.TrimSpace(pm.Bridge),
		WAN:         strings.TrimSpace(pm.WAN),
		DynWanTag:   strings.TrimSpace(pm.DynWanTag),
		HairpinTag:  strings.TrimSpace(pm.HairpinTag),
		AddressList: strings.TrimSpace(pm.AddressList),
	}
	for _, m := range pm.Mappings {
		item := PortMapping{
			Protocol:    strings.TrimSpace(m.Protocol),
			DstPort:     strings.TrimSpace(m.DstPort),
			ToAddresses: strings.TrimSpace(m.ToAddresses),
			ToPorts:     strings.TrimSpace(m.ToPorts),
			Comment:     strings.TrimSpace(m.Comment),
			SrcAddress:  strings.TrimSpace(m.SrcAddress),
		}
		if item.DstPort == "" && item.ToAddresses == "" && item.ToPorts == "" && item.Comment == "" && item.SrcAddress == "" {
			continue
		}
		out.Mappings = append(out.Mappings, item)
	}
	return out
}

func encryptProfilePayload(name, password string, cfg SetupConfig, pm PortMappingConfig) (saltB64 string, iters int, nonceB64 string, ciphertextB64 string, err error) {
	plain, err := json.Marshal(encryptedProfilePayload{
		Setup:       cfg,
		PortMapping: pm,
	})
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

func decryptProfilePayload(entry SetupProfile, password string) (SetupConfig, PortMappingConfig, error) {
	if entry.Cipher != profileCipherAES256GCM {
		return SetupConfig{}, PortMappingConfig{}, fmt.Errorf("不支持的档案加密格式: %q", entry.Cipher)
	}
	if entry.KDFIters < profileKDFMinIters || entry.KDFIters > profileKDFMaxIters {
		return SetupConfig{}, PortMappingConfig{}, fmt.Errorf("%w: 无效的 KDF 迭代次数", ErrProfileDecryptFailed)
	}
	salt, err := base64.StdEncoding.DecodeString(entry.KDFSalt)
	if err != nil || len(salt) < 8 {
		return SetupConfig{}, PortMappingConfig{}, fmt.Errorf("%w: 无效的盐值", ErrProfileDecryptFailed)
	}
	nonce, err := base64.StdEncoding.DecodeString(entry.Nonce)
	if err != nil || len(nonce) != profileGCMNonceBytes {
		return SetupConfig{}, PortMappingConfig{}, fmt.Errorf("%w: 无效的 nonce", ErrProfileDecryptFailed)
	}
	ct, err := base64.StdEncoding.DecodeString(entry.Ciphertext)
	if err != nil || len(ct) == 0 {
		return SetupConfig{}, PortMappingConfig{}, fmt.Errorf("%w: 无效的密文", ErrProfileDecryptFailed)
	}
	key, err := pbkdf2.Key(sha256.New, password, salt, entry.KDFIters, profileKDFKeyBytes)
	if err != nil {
		return SetupConfig{}, PortMappingConfig{}, fmt.Errorf("派生密钥失败: %w", err)
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return SetupConfig{}, PortMappingConfig{}, fmt.Errorf("初始化解密器失败: %w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return SetupConfig{}, PortMappingConfig{}, fmt.Errorf("初始化 GCM 失败: %w", err)
	}
	plain, err := gcm.Open(nil, nonce, ct, profileAAD(entry.Name))
	if err != nil {
		return SetupConfig{}, PortMappingConfig{}, ErrProfileDecryptFailed
	}
	var probe struct {
		Setup       json.RawMessage `json:"setup"`
		PortMapping json.RawMessage `json:"port_mapping"`
	}
	if err := json.Unmarshal(plain, &probe); err != nil {
		return SetupConfig{}, PortMappingConfig{}, fmt.Errorf("%w: 解密结果解析失败", ErrProfileDecryptFailed)
	}
	if len(probe.Setup) > 0 || len(probe.PortMapping) > 0 {
		var payload encryptedProfilePayload
		if err := json.Unmarshal(plain, &payload); err != nil {
			return SetupConfig{}, PortMappingConfig{}, fmt.Errorf("%w: 解密结果解析失败", ErrProfileDecryptFailed)
		}
		return payload.Setup, payload.PortMapping, nil
	}
	// Legacy encrypted profiles stored SetupConfig directly at the top level.
	var cfg SetupConfig
	if err := json.Unmarshal(plain, &cfg); err != nil {
		return SetupConfig{}, PortMappingConfig{}, fmt.Errorf("%w: 解密结果解析失败", ErrProfileDecryptFailed)
	}
	return cfg, PortMappingConfig{}, nil
}

func (s *Service) settingsFilePath() string {
	return filepath.Join(s.Paths.StateDir, "settings.json")
}

func (s *Service) readLocalSettings() (localSettingsPayload, error) {
	p := s.settingsFilePath()
	raw, err := os.ReadFile(p)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return localSettingsPayload{}, nil
		}
		return localSettingsPayload{}, fmt.Errorf("读取本机设置 %s 失败: %w", p, err)
	}
	var payload localSettingsPayload
	if err := json.Unmarshal(raw, &payload); err != nil {
		return localSettingsPayload{}, fmt.Errorf("解析本机设置 %s 失败: %w", p, err)
	}
	return payload, nil
}

func writeFileAtomic0600(path string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return fmt.Errorf("创建目录失败: %w", err)
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return fmt.Errorf("写入临时文件失败: %w", err)
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return fmt.Errorf("保存文件失败: %w", err)
	}
	return nil
}

func (s *Service) writeLocalSettings(payload localSettingsPayload) error {
	data, err := json.MarshalIndent(payload, "", "  ")
	if err != nil {
		return fmt.Errorf("序列化本机设置失败: %w", err)
	}
	return writeFileAtomic0600(s.settingsFilePath(), append(data, '\n'))
}

func (s *Service) resolveWorkDir() (activeDir string, configured string, isCustom bool, err error) {
	defaultDir := filepath.Dir(s.Paths.ROSProfilesFile)
	settings, err := s.readLocalSettings()
	if err != nil {
		return "", "", false, err
	}
	configured = strings.TrimSpace(settings.ROSWorkDir)
	if configured == "" {
		return defaultDir, "", false, nil
	}
	expanded := filepath.Clean(s.Paths.ExpandHome(configured))
	if !filepath.IsAbs(expanded) {
		return "", "", false, fmt.Errorf("无效的工作目录配置 %q: 必须是绝对路径或以 ~/ 开头", configured)
	}
	return expanded, configured, true, nil
}

func (s *Service) profilesFilePath() string {
	activeDir, _, isCustom, err := s.resolveWorkDir()
	if err != nil || !isCustom {
		return s.Paths.ROSProfilesFile
	}
	return filepath.Join(activeDir, "ros-profiles.json")
}

func resolveSymlinkTarget(path string) string {
	info, err := os.Lstat(path)
	if err != nil || info.Mode()&os.ModeSymlink == 0 {
		return path
	}
	if realPath, err := filepath.EvalSymlinks(path); err == nil && realPath != "" {
		return realPath
	}
	return path
}

// ProfileState returns saved profiles along with the active ros-setup work directory metadata.
func (s *Service) ProfileState() (*ProfileListResult, error) {
	activeDir, configured, isCustom, err := s.resolveWorkDir()
	if err != nil {
		return nil, err
	}
	profiles, err := s.ListProfiles()
	if err != nil {
		return nil, err
	}
	defaultDir := filepath.Dir(s.Paths.ROSProfilesFile)
	profilesFile := s.profilesFilePath()
	return &ProfileListResult{
		Profiles:            profiles,
		WorkDir:             activeDir,
		ConfiguredWorkDir:   configured,
		DisplayWorkDir:      s.Paths.CollapseHome(activeDir),
		DefaultWorkDir:      s.Paths.CollapseHome(defaultDir),
		ProfilesFile:        profilesFile,
		DisplayProfilesFile: s.Paths.CollapseHome(profilesFile),
		IsCustomWorkDir:     isCustom,
	}, nil
}

// SetProfileWorkDir switches the active ros-setup profile work directory (persisted locally in settings.json).
func (s *Service) SetProfileWorkDir(req SetProfileWorkDirRequest) (*ProfileListResult, error) {
	oldFile := s.profilesFilePath()
	raw := strings.TrimSpace(req.WorkDir)
	if strings.ContainsAny(raw, "\r\n\x00") {
		return nil, fmt.Errorf("工作目录不能包含换行或空字符")
	}

	settings, err := s.readLocalSettings()
	if err != nil {
		return nil, err
	}

	if raw == "" {
		defaultDir := filepath.Dir(s.Paths.ROSProfilesFile)
		defaultFile := s.Paths.ROSProfilesFile
		if req.MigrateExisting {
			if err := migrateProfilesFile(oldFile, defaultFile); err != nil {
				return nil, err
			}
		}
		_ = defaultDir
		settings.ROSWorkDir = ""
		if err := s.writeLocalSettings(settings); err != nil {
			return nil, err
		}
		return s.ProfileState()
	}

	expanded := filepath.Clean(s.Paths.ExpandHome(raw))
	if !filepath.IsAbs(expanded) {
		return nil, fmt.Errorf("工作目录必须是绝对路径或以 ~/ 开头: %q", raw)
	}
	if info, statErr := os.Stat(expanded); statErr == nil && !info.IsDir() {
		return nil, fmt.Errorf("目标路径不是目录: %s", expanded)
	}
	if err := os.MkdirAll(expanded, 0o700); err != nil {
		return nil, fmt.Errorf("创建工作目录 %s 失败: %w", expanded, err)
	}

	newFile := filepath.Join(expanded, "ros-profiles.json")
	if req.MigrateExisting {
		if err := migrateProfilesFile(oldFile, newFile); err != nil {
			return nil, err
		}
	}

	settings.ROSWorkDir = raw
	if err := s.writeLocalSettings(settings); err != nil {
		return nil, err
	}
	return s.ProfileState()
}

func migrateProfilesFile(srcFile, dstFile string) error {
	if filepath.Clean(srcFile) == filepath.Clean(dstFile) {
		return nil
	}
	data, err := os.ReadFile(srcFile)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return fmt.Errorf("读取当前档案文件失败: %w", err)
	}
	if _, err := os.Stat(dstFile); err == nil {
		return fmt.Errorf("目标目录已存在 ros-profiles.json，未执行覆盖；如需直接使用目标目录档案，请取消勾选「迁移当前档案」")
	} else if !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("检查目标档案文件失败: %w", err)
	}
	return writeFileAtomic0600(dstFile, data)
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
		if !payload.Profiles[i].Encrypted {
			if payload.Profiles[i].SubnetHint == "" {
				payload.Profiles[i].SubnetHint = strings.TrimSpace(payload.Profiles[i].Setup.Subnet)
				if payload.Profiles[i].SubnetHint == "" {
					payload.Profiles[i].SubnetHint = strings.TrimSpace(payload.Profiles[i].PortMapping.Subnet)
				}
			}
			if payload.Profiles[i].PortMappingCount == 0 && len(payload.Profiles[i].PortMapping.Mappings) > 0 {
				payload.Profiles[i].PortMappingCount = len(payload.Profiles[i].PortMapping.Mappings)
			}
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
	name, err := normalizeProfileName(req.Name)
	if err != nil {
		return nil, err
	}

	profiles, err := s.ListProfiles()
	if err != nil {
		return nil, err
	}

	now := time.Now().Format(time.RFC3339)
	pm := sanitizePortMappingForProfile(req.PortMapping)
	subnetHint := strings.TrimSpace(req.Setup.Subnet)
	if subnetHint == "" {
		subnetHint = pm.Subnet
	}
	pmCount := len(pm.Mappings)
	var entry SetupProfile

	if req.Password != "" {
		saltB64, iters, nonceB64, ctB64, err := encryptProfilePayload(name, req.Password, req.Setup, pm)
		if err != nil {
			return nil, err
		}
		entry = SetupProfile{
			Name:             name,
			UpdatedAt:        now,
			IncludeSecrets:   true,
			Encrypted:        true,
			Cipher:           profileCipherAES256GCM,
			KDFSalt:          saltB64,
			KDFIters:         iters,
			Nonce:            nonceB64,
			Ciphertext:       ctB64,
			SubnetHint:       subnetHint,
			PortMappingCount: pmCount,
		}
	} else {
		cfg := redactSetupSecrets(req.Setup)
		entry = SetupProfile{
			Name:             name,
			UpdatedAt:        now,
			IncludeSecrets:   false,
			Encrypted:        false,
			SubnetHint:       subnetHint,
			PortMappingCount: pmCount,
			Setup:            cfg,
			PortMapping:      pm,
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
		cfg, pm, err := decryptProfilePayload(item, password)
		if err != nil {
			return nil, err
		}
		return &SetupProfile{
			Name:             item.Name,
			UpdatedAt:        item.UpdatedAt,
			IncludeSecrets:   item.IncludeSecrets,
			Encrypted:        true,
			SubnetHint:       item.SubnetHint,
			PortMappingCount: len(pm.Mappings),
			Setup:            cfg,
			PortMapping:      pm,
		}, nil
	}
	return nil, fmt.Errorf("%w: %q", ErrProfileNotFound, target)
}

// RenameProfile renames a saved ros-setup profile without changing its settings.
// Encrypted profiles are re-encrypted under the new name because the name is part
// of the authenticated data, so the correct password is required.
func (s *Service) RenameProfile(req RenameSetupProfileRequest) ([]SetupProfile, error) {
	oldName := strings.TrimSpace(req.Name)
	newName, err := normalizeProfileName(req.NewName)
	if err != nil {
		return nil, err
	}
	profiles, err := s.ListProfiles()
	if err != nil {
		return nil, err
	}
	idx := -1
	for i := range profiles {
		switch profiles[i].Name {
		case oldName:
			idx = i
		case newName:
			return nil, fmt.Errorf("%w: %q", ErrProfileExists, newName)
		}
	}
	if idx < 0 {
		return nil, fmt.Errorf("%w: %q", ErrProfileNotFound, oldName)
	}
	if newName == oldName {
		return profiles, nil
	}

	entry := &profiles[idx]
	if entry.Encrypted {
		if req.Password == "" {
			return nil, ErrProfilePasswordRequired
		}
		cfg, pm, err := decryptProfilePayload(*entry, req.Password)
		if err != nil {
			return nil, err
		}
		entry.KDFSalt, entry.KDFIters, entry.Nonce, entry.Ciphertext, err = encryptProfilePayload(newName, req.Password, cfg, pm)
		if err != nil {
			return nil, err
		}
	}
	entry.Name = newName
	if err := s.writeProfiles(profiles); err != nil {
		return nil, err
	}
	return s.ListProfiles()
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
	p := resolveSymlinkTarget(s.profilesFilePath())
	data, err := json.MarshalIndent(profileFilePayload{Profiles: profiles}, "", "  ")
	if err != nil {
		return fmt.Errorf("序列化档案失败: %w", err)
	}
	return writeFileAtomic0600(p, append(data, '\n'))
}
