package ros

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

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

func (s *Service) profilesFilePath() string {
	return s.Paths.ROSProfilesFile
}

// ListProfiles returns all saved ros-setup profiles sorted by name.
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
	sort.Slice(payload.Profiles, func(i, j int) bool {
		return strings.ToLower(payload.Profiles[i].Name) < strings.ToLower(payload.Profiles[j].Name)
	})
	return payload.Profiles, nil
}

// SaveProfile creates or overwrites a named ros-setup profile (redacting secrets by default).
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

	cfg := req.Setup
	if !req.IncludeSecrets {
		cfg = redactSetupSecrets(cfg)
	}
	entry := SetupProfile{
		Name:           name,
		UpdatedAt:      time.Now().Format(time.RFC3339),
		IncludeSecrets: req.IncludeSecrets,
		Setup:          cfg,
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
		return nil, fmt.Errorf("未找到配置档案: %q", target)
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
