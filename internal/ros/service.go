package ros

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"git-ssh-studio/internal/paths"
	"git-ssh-studio/internal/safefs"
)

// Service orchestrates reading/saving RouterOS config files and generating scripts.
type Service struct {
	Paths  *paths.Paths
	SafeFS *safefs.Manager
}

// ResolveConfigPath returns the explicit config path or defaults to `config` in the same directory.
func (s *Service) ResolveConfigPath(customPath string) string {
	trimmed := strings.TrimSpace(customPath)
	if trimmed == "" {
		return s.Paths.ROSConfigFile
	}
	expanded := s.Paths.ExpandHome(trimmed)
	if abs, err := filepath.Abs(expanded); err == nil {
		return filepath.Clean(abs)
	}
	return filepath.Clean(expanded)
}

// Overview inspects the target (or default same-dir) config file and returns parsed state + script preview.
func (s *Service) Overview(customPath string) (*Overview, error) {
	cfgPath := s.ResolveConfigPath(customPath)
	ov := &Overview{
		DefaultConfigPath: s.Paths.ROSConfigFile,
		ConfigPath:        cfgPath,
		DisplayPath:       s.Paths.CollapseHome(cfgPath),
		Setup:             WithSetupDefaults(SetupConfig{}),
		ConfigTemplate:    ConfigTemplate(),
	}

	raw, err := os.ReadFile(cfgPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return ov, nil
		}
		return nil, fmt.Errorf("读取配置文件 %s 失败: %w", cfgPath, err)
	}

	ov.ConfigExists = true
	ov.RawConfig = string(raw)

	parsed, parseErr := ParseConfig(string(raw), false)
	if parseErr != nil {
		ov.ParseError = parseErr.Error()
		return ov, nil
	}

	ov.PortMapping = parsed.PortMapping
	ov.Setup = WithSetupDefaults(parsed.Setup)

	if pmRes, genErr := GeneratePortMapping(parsed.PortMapping); genErr != nil {
		ov.ScriptError = genErr.Error()
	} else {
		ov.PortMappingScript = pmRes.Script
	}

	return ov, nil
}

// GeneratePortMappingFromFile reads config (defaulting to same-dir config) and produces NAT rules.
func (s *Service) GeneratePortMappingFromFile(customPath string) (*PortMappingResult, error) {
	cfgPath := s.ResolveConfigPath(customPath)
	raw, err := os.ReadFile(cfgPath)
	if err != nil {
		return nil, fmt.Errorf("读取配置文件 %s 失败: %w", cfgPath, err)
	}
	parsed, err := ParseConfig(string(raw), false)
	if err != nil {
		return nil, err
	}
	res, err := GeneratePortMapping(parsed.PortMapping)
	if err != nil {
		return nil, err
	}
	res.ConfigPath = cfgPath
	res.DisplayPath = s.Paths.CollapseHome(cfgPath)
	return res, nil
}

// SetupFromConfig loads defaults from customPath (or same-dir config if present) and applies overrides.
func (s *Service) SetupFromConfig(customPath string, explicitConfig bool, overrides SetupConfig) (*SetupResult, error) {
	base := SetupConfig{}
	cfgPath := s.ResolveConfigPath(customPath)
	usedPath := ""

	raw, err := os.ReadFile(cfgPath)
	if err != nil {
		if explicitConfig || !errors.Is(err, os.ErrNotExist) {
			return nil, fmt.Errorf("读取配置文件 %s 失败: %w", cfgPath, err)
		}
	} else {
		parsed, parseErr := ParseConfig(string(raw), explicitConfig)
		if parseErr != nil {
			return nil, parseErr
		}
		base = parsed.Setup
		usedPath = cfgPath
	}

	merged := MergeSetupConfig(base, overrides)
	res, err := GenerateSetup(merged)
	if err != nil {
		return nil, err
	}
	if usedPath != "" {
		res.ConfigPath = usedPath
		res.DisplayPath = s.Paths.CollapseHome(usedPath)
	}
	return res, nil
}

// MergeSetupConfig overlays non-zero fields from over onto base so CLI and service share one merge rule.
func MergeSetupConfig(base, over SetupConfig) SetupConfig {
	pickStr := func(o, b string) string {
		if o != "" {
			return o
		}
		return b
	}
	pickInt := func(o, b int) int {
		if o != 0 {
			return o
		}
		return b
	}
	pickBoolPtr := func(o, b *bool) *bool {
		if o != nil {
			return o
		}
		return b
	}
	pickIntPtr := func(o, b *int) *int {
		if o != nil {
			return o
		}
		return b
	}
	extraServices := base.ExtraServices
	if len(over.ExtraServices) > 0 {
		extraServices = append([]ExtraServiceConfig(nil), over.ExtraServices...)
	} else if len(extraServices) > 0 {
		extraServices = append([]ExtraServiceConfig(nil), extraServices...)
	}
	lanRoutes := base.LanRoutes
	if len(over.LanRoutes) > 0 {
		lanRoutes = append([]LanRouteConfig(nil), over.LanRoutes...)
	} else if len(lanRoutes) > 0 {
		lanRoutes = append([]LanRouteConfig(nil), lanRoutes...)
	}
	staticRoutes := base.StaticRoutes
	if len(over.StaticRoutes) > 0 {
		staticRoutes = append([]StaticRouteConfig(nil), over.StaticRoutes...)
	} else if len(staticRoutes) > 0 {
		staticRoutes = append([]StaticRouteConfig(nil), staticRoutes...)
	}
	return SetupConfig{
		TargetROSVersion:        pickStr(over.TargetROSVersion, base.TargetROSVersion),
		StartupDelaySec:         pickIntPtr(over.StartupDelaySec, base.StartupDelaySec),
		SelfDeleteScript:        pickBoolPtr(over.SelfDeleteScript, base.SelfDeleteScript),
		ScriptFilename:          pickStr(over.ScriptFilename, base.ScriptFilename),
		Subnet:                  pickStr(over.Subnet, base.Subnet),
		RouterIP:                pickStr(over.RouterIP, base.RouterIP),
		DHCPGateway:             pickStr(over.DHCPGateway, base.DHCPGateway),
		DHCPDNS:                 pickStr(over.DHCPDNS, base.DHCPDNS),
		DNSServer:               pickStr(over.DNSServer, base.DNSServer),
		DNSCacheSize:            pickStr(over.DNSCacheSize, base.DNSCacheSize),
		BrName:                  pickStr(over.BrName, base.BrName),
		PoolName:                pickStr(over.PoolName, base.PoolName),
		DHCPPoolStart:           pickStr(over.DHCPPoolStart, base.DHCPPoolStart),
		DHCPPoolEnd:             pickStr(over.DHCPPoolEnd, base.DHCPPoolEnd),
		LeaseTime:               pickStr(over.LeaseTime, base.LeaseTime),
		WanPort:                 pickInt(over.WanPort, base.WanPort),
		WanEthName:              pickStr(over.WanEthName, base.WanEthName),
		EnableTimeNTP:           pickBoolPtr(over.EnableTimeNTP, base.EnableTimeNTP),
		TimeZone:                pickStr(over.TimeZone, base.TimeZone),
		EnableNTP:               pickBoolPtr(over.EnableNTP, base.EnableNTP),
		NTPServers:              pickStr(over.NTPServers, base.NTPServers),
		WanMode:                 pickStr(over.WanMode, base.WanMode),
		PPPoEUser:               pickStr(over.PPPoEUser, base.PPPoEUser),
		PPPoEPassword:           pickStr(over.PPPoEPassword, base.PPPoEPassword),
		PPPoEName:               pickStr(over.PPPoEName, base.PPPoEName),
		EnableModemAccess:       over.EnableModemAccess || base.EnableModemAccess,
		ModemInterfaceIP:        pickStr(over.ModemInterfaceIP, base.ModemInterfaceIP),
		AdminUser:               pickStr(over.AdminUser, base.AdminUser),
		AdminUserPassword:       pickStr(over.AdminUserPassword, base.AdminUserPassword),
		DisableDefaultAdmin:     pickBoolPtr(over.DisableDefaultAdmin, base.DisableDefaultAdmin),
		EnableServices:          pickBoolPtr(over.EnableServices, base.EnableServices),
		SSHPort:                 pickStr(over.SSHPort, base.SSHPort),
		WWWPort:                 pickStr(over.WWWPort, base.WWWPort),
		WinboxPort:              pickStr(over.WinboxPort, base.WinboxPort),
		SSHLanOnly:              pickBoolPtr(over.SSHLanOnly, base.SSHLanOnly),
		WWWLanOnly:              pickBoolPtr(over.WWWLanOnly, base.WWWLanOnly),
		WinboxLanOnly:           pickBoolPtr(over.WinboxLanOnly, base.WinboxLanOnly),
		DisableLegacySvcs:        pickBoolPtr(over.DisableLegacySvcs, base.DisableLegacySvcs),
		MacServerLanOnly:          pickBoolPtr(over.MacServerLanOnly, base.MacServerLanOnly),
		NeighborDiscoveryLanOnly:  pickBoolPtr(over.NeighborDiscoveryLanOnly, base.NeighborDiscoveryLanOnly),
		EnableMgmtBruteForceGuard: pickBoolPtr(over.EnableMgmtBruteForceGuard, base.EnableMgmtBruteForceGuard),
		MgmtGuardMaxAttempts:      pickInt(over.MgmtGuardMaxAttempts, base.MgmtGuardMaxAttempts),
		MgmtGuardWindow:           pickStr(over.MgmtGuardWindow, base.MgmtGuardWindow),
		MgmtGuardBanDuration:      pickStr(over.MgmtGuardBanDuration, base.MgmtGuardBanDuration),
		MgmtWhitelist:             pickStr(over.MgmtWhitelist, base.MgmtWhitelist),
		EnableMgmtModeSwitch:      over.EnableMgmtModeSwitch || base.EnableMgmtModeSwitch,
		MgmtDefaultMode:           pickStr(over.MgmtDefaultMode, base.MgmtDefaultMode),
		ExtraServices:             extraServices,
		EnableSSHConfig:         over.EnableSSHConfig || base.EnableSSHConfig,
		SSHStrongCrypto:         pickBoolPtr(over.SSHStrongCrypto, base.SSHStrongCrypto),
		SSHPublicKey:            pickStr(over.SSHPublicKey, base.SSHPublicKey),
		SSHKeyComment:           pickStr(over.SSHKeyComment, base.SSHKeyComment),
		SSHHostKeyType:          pickStr(over.SSHHostKeyType, base.SSHHostKeyType),
		SSHKnownHostsValidation: pickBoolPtr(over.SSHKnownHostsValidation, base.SSHKnownHostsValidation),
		EnableFirewall:          pickBoolPtr(over.EnableFirewall, base.EnableFirewall),
		EnableDDNS:              pickBoolPtr(over.EnableDDNS, base.EnableDDNS),
		EnableUPnPDrop:          pickBoolPtr(over.EnableUPnPDrop, base.EnableUPnPDrop),
		EnableUPnP:              over.EnableUPnP || base.EnableUPnP,
		UPnPAllowDisableExt:     pickBoolPtr(over.UPnPAllowDisableExt, base.UPnPAllowDisableExt),
		UPnPWhitelist:           pickStr(over.UPnPWhitelist, base.UPnPWhitelist),
		EnableLogFilter:         pickBoolPtr(over.EnableLogFilter, base.EnableLogFilter),
		LogFilterTopics:         pickStr(over.LogFilterTopics, base.LogFilterTopics),
		EnableConntrackTuning:   pickBoolPtr(over.EnableConntrackTuning, base.EnableConntrackTuning),
		ConntrackUDPTimeout:     pickStr(over.ConntrackUDPTimeout, base.ConntrackUDPTimeout),
		EnableFastTrack:         pickBoolPtr(over.EnableFastTrack, base.EnableFastTrack),
		EnableIPv6:              over.EnableIPv6 || base.EnableIPv6,
		IPv6PoolName:            pickStr(over.IPv6PoolName, base.IPv6PoolName),
		IPv6PrefixLength:        pickInt(over.IPv6PrefixLength, base.IPv6PrefixLength),
		IPv6Interface:           pickStr(over.IPv6Interface, base.IPv6Interface),
		IPv6NDMTU:               pickInt(over.IPv6NDMTU, base.IPv6NDMTU),
		IPv6NDAdvertiseDNS:      pickBoolPtr(over.IPv6NDAdvertiseDNS, base.IPv6NDAdvertiseDNS),
		IPv6EnableFirewall:      pickBoolPtr(over.IPv6EnableFirewall, base.IPv6EnableFirewall),
		IPv6DropNonLAN:          pickBoolPtr(over.IPv6DropNonLAN, base.IPv6DropNonLAN),
		EnableEmail:             pickBoolPtr(over.EnableEmail, base.EnableEmail),
		EmailHost:               pickStr(over.EmailHost, base.EmailHost),
		EmailPort:               pickStr(over.EmailPort, base.EmailPort),
		EmailTLS:                pickStr(over.EmailTLS, base.EmailTLS),
		EmailUser:               pickStr(over.EmailUser, base.EmailUser),
		EmailFrom:               pickStr(over.EmailFrom, base.EmailFrom),
		EmailPassword:           pickStr(over.EmailPassword, base.EmailPassword),
		EnableBackup:            over.EnableBackup || base.EnableBackup,
		BackupEmailTo:           pickStr(over.BackupEmailTo, base.BackupEmailTo),
		BackupPrefix:            pickStr(over.BackupPrefix, base.BackupPrefix),
		BackupInterval:          pickStr(over.BackupInterval, base.BackupInterval),
		BackupEncrypt:           over.BackupEncrypt || base.BackupEncrypt,
		BackupPassword:          pickStr(over.BackupPassword, base.BackupPassword),
		BackupIncludeRSC:        pickBoolPtr(over.BackupIncludeRSC, base.BackupIncludeRSC),
		EnableCFDDNS:            over.EnableCFDDNS || base.EnableCFDDNS,
		CFDDNSZoneID:            pickStr(over.CFDDNSZoneID, base.CFDDNSZoneID),
		CFDDNSToken:             pickStr(over.CFDDNSToken, base.CFDDNSToken),
		CFDDNSDomain:            pickStr(over.CFDDNSDomain, base.CFDDNSDomain),
		CFDDNSRecordV4:          pickBoolPtr(over.CFDDNSRecordV4, base.CFDDNSRecordV4),
		CFDDNSRecordV6:          pickBoolPtr(over.CFDDNSRecordV6, base.CFDDNSRecordV6),
		CFDDNSMailTo:            pickStr(over.CFDDNSMailTo, base.CFDDNSMailTo),
		CFDDNSTitle:             pickStr(over.CFDDNSTitle, base.CFDDNSTitle),
		CFDDNSTTL:               pickInt(over.CFDDNSTTL, base.CFDDNSTTL),
		CFDDNSProxied:           over.CFDDNSProxied || base.CFDDNSProxied,
		CFDDNSV4Interface:       pickStr(over.CFDDNSV4Interface, base.CFDDNSV4Interface),
		CFDDNSV6Interface:       pickStr(over.CFDDNSV6Interface, base.CFDDNSV6Interface),
		CFDDNSV4CacheList:       pickStr(over.CFDDNSV4CacheList, base.CFDDNSV4CacheList),
		CFDDNSV6CacheList:       pickStr(over.CFDDNSV6CacheList, base.CFDDNSV6CacheList),
		CFDDNSSyncPubIP:         pickBoolPtr(over.CFDDNSSyncPubIP, base.CFDDNSSyncPubIP),
		CFDDNSV4PubList:         pickStr(over.CFDDNSV4PubList, base.CFDDNSV4PubList),
		CFDDNSFastInterval:      pickStr(over.CFDDNSFastInterval, base.CFDDNSFastInterval),
		CFDDNSSyncInterval:      pickStr(over.CFDDNSSyncInterval, base.CFDDNSSyncInterval),
		CFDDNSPPPOnUp:           pickBoolPtr(over.CFDDNSPPPOnUp, base.CFDDNSPPPOnUp),
		EnableLanRoutes:         over.EnableLanRoutes || base.EnableLanRoutes,
		LanRouteOptionName:      pickStr(over.LanRouteOptionName, base.LanRouteOptionName),
		LanRoutes:               lanRoutes,
		StaticRoutes:            staticRoutes,
	}
}

// SaveConfig validates and saves updated config content to target (defaulting to same-dir config).
func (s *Service) SaveConfig(req SaveConfigRequest) (*EditResult, error) {
	cfgPath := s.ResolveConfigPath(req.ConfigPath)
	display := s.Paths.CollapseHome(cfgPath)

	var updated string
	if req.UseRaw {
		if _, err := ParseConfig(req.RawContent, false); err != nil {
			return nil, err
		}
		updated = req.RawContent
		if updated != "" && !strings.HasSuffix(updated, "\n") {
			updated += "\n"
		}
	} else {
		var orig string
		if raw, err := os.ReadFile(cfgPath); err == nil {
			orig = string(raw)
		} else if !errors.Is(err, os.ErrNotExist) {
			return nil, err
		}
		updated = RenderUpdatedConfig(orig, req.PortMapping)
		if _, err := ParseConfig(updated, false); err != nil {
			return nil, err
		}
	}

	chg, err := s.SafeFS.BuildChange(cfgPath, display, updated, 0o600)
	if err != nil {
		return nil, err
	}

	changes := []safefs.FileChange{chg}
	hasDiff := chg.Diff != ""
	if req.DryRun || !hasDiff {
		return &EditResult{
			DryRun:  req.DryRun,
			HasDiff: hasDiff,
			Changes: changes,
		}, nil
	}

	rec, err := s.SafeFS.ApplyChanges("更新 RouterOS 配置文件 "+display, changes, func() error {
		raw, err := os.ReadFile(cfgPath)
		if err != nil {
			return err
		}
		_, err = ParseConfig(string(raw), false)
		return err
	})
	if err != nil {
		return nil, err
	}

	res := &EditResult{
		DryRun:  false,
		HasDiff: true,
		Changes: changes,
	}
	if rec != nil {
		res.BackupID = rec.ID
	}
	return res, nil
}

// SaveSetupConfig writes ros-setup key=value lines back to target .conf (preserving existing portMapping entries).
func (s *Service) SaveSetupConfig(req SaveSetupConfigRequest) (*EditResult, error) {
	cfgPath := s.ResolveConfigPath(req.ConfigPath)
	display := s.Paths.CollapseHome(cfgPath)

	var orig string
	if raw, err := os.ReadFile(cfgPath); err == nil {
		orig = string(raw)
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}

	updated := RenderUpdatedSetupConfig(orig, req.Setup, req.RedactSecrets)
	if _, err := ParseConfig(updated, false); err != nil {
		return nil, err
	}

	chg, err := s.SafeFS.BuildChange(cfgPath, display, updated, 0o600)
	if err != nil {
		return nil, err
	}
	changes := []safefs.FileChange{chg}
	hasDiff := chg.Diff != ""
	if req.DryRun || !hasDiff {
		return &EditResult{DryRun: req.DryRun, HasDiff: hasDiff, Changes: changes}, nil
	}
	rec, err := s.SafeFS.ApplyChanges("更新 ros-setup 配置文件 "+display, changes, func() error {
		raw, err := os.ReadFile(cfgPath)
		if err != nil {
			return err
		}
		_, err = ParseConfig(string(raw), false)
		return err
	})
	if err != nil {
		return nil, err
	}
	res := &EditResult{DryRun: false, HasDiff: true, Changes: changes}
	if rec != nil {
		res.BackupID = rec.ID
	}
	return res, nil
}
