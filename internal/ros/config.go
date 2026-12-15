package ros

import (
	"fmt"
	"regexp"
	"strings"
)

var validConfigKey = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)

// ParseConfig parses a RouterOS config file containing key=value directives and optional mappings=(...).
// When strictSetupOnly is true, only ros-setup keys are accepted (matching ros-setup.sh -c).
func ParseConfig(raw string, strictSetupOnly bool) (*ParsedConfig, error) {
	res := &ParsedConfig{Raw: raw}
	lines := strings.Split(strings.ReplaceAll(raw, "\r\n", "\n"), "\n")

	inMappings := false
	for i, origLine := range lines {
		lineNo := i + 1
		trimmed := strings.TrimSpace(origLine)

		if inMappings {
			if trimmed == "" || strings.HasPrefix(trimmed, "#") {
				continue
			}
			if idx := strings.Index(trimmed, ")"); idx >= 0 {
				before := strings.TrimSpace(trimmed[:idx])
				if before != "" {
					if err := appendMappingItems(&res.PortMapping.Mappings, before, lineNo); err != nil {
						return nil, err
					}
				}
				inMappings = false
				continue
			}
			if err := appendMappingItems(&res.PortMapping.Mappings, trimmed, lineNo); err != nil {
				return nil, err
			}
			continue
		}

		if trimmed == "" || strings.HasPrefix(trimmed, "#") {
			continue
		}

		eqIdx := strings.IndexByte(trimmed, '=')
		if eqIdx < 0 {
			return nil, fmt.Errorf("第 %d 行配置格式无效: 缺少 '='", lineNo)
		}

		key := strings.TrimSpace(trimmed[:eqIdx])
		val := strings.TrimSpace(trimmed[eqIdx+1:])
		if !validConfigKey.MatchString(key) {
			return nil, fmt.Errorf("第 %d 行配置键名无效: %q", lineNo, key)
		}

		if key == "mappings" && strings.HasPrefix(val, "(") {
			if strictSetupOnly {
				return nil, fmt.Errorf("不支持的 ros-setup 配置键: %s", key)
			}
			inner := strings.TrimSpace(val[1:])
			if closeIdx := strings.Index(inner, ")"); closeIdx >= 0 {
				before := strings.TrimSpace(inner[:closeIdx])
				if before != "" {
					if err := appendMappingItems(&res.PortMapping.Mappings, before, lineNo); err != nil {
						return nil, err
					}
				}
			} else {
				if inner != "" {
					if err := appendMappingItems(&res.PortMapping.Mappings, inner, lineNo); err != nil {
						return nil, err
					}
				}
				inMappings = true
			}
			continue
		}

		if err := applyConfigKey(res, key, val, strictSetupOnly); err != nil {
			return nil, err
		}
	}

	if inMappings {
		return nil, fmt.Errorf("mappings=( 缺少闭合括号 ')'")
	}

	return res, nil
}

func applyConfigKey(res *ParsedConfig, key, val string, strictSetupOnly bool) error {
	if isSetupKey(key) {
		setSetupField(&res.Setup, key, val)
		if key == "subnet" {
			res.PortMapping.Subnet = unquoteBashScalar(val)
		}
		if key == "brName" && res.PortMapping.Bridge == "" {
			res.PortMapping.Bridge = unquoteBashScalar(val)
		}
		if key == "pppoeName" && res.PortMapping.WAN == "" {
			res.PortMapping.WAN = unquoteBashScalar(val)
		}
		return nil
	}

	if strictSetupOnly {
		return fmt.Errorf("不支持的 ros-setup 配置键: %s", key)
	}

	unquoted := unquoteBashScalar(val)
	switch key {
	case "gateway":
		res.PortMapping.Gateway = unquoted
	case "bridge":
		res.PortMapping.Bridge = unquoted
		if res.Setup.BrName == "" {
			res.Setup.BrName = unquoted
		}
	case "wan":
		res.PortMapping.WAN = unquoted
		if res.Setup.PPPoEName == "" {
			res.Setup.PPPoEName = unquoted
		}
	case "dynWanTag":
		res.PortMapping.DynWanTag = unquoted
	case "hairpinTag":
		res.PortMapping.HairpinTag = unquoted
	case "addressList":
		res.PortMapping.AddressList = unquoted
	default:
		return fmt.Errorf("不支持的配置键: %s", key)
	}
	return nil
}

func isSetupKey(key string) bool {
	switch key {
	case "subnet", "pppoeUser", "pppoePassword", "emailUser", "emailPassword", "emailHost",
		"sshPort", "wwwPort", "winboxPort", "adminUser", "adminUserPassword",
		"dnsServer", "brName", "poolName", "pppoeName":
		return true
	default:
		return false
	}
}

func setSetupField(cfg *SetupConfig, key, val string) {
	switch key {
	case "subnet":
		cfg.Subnet = val
	case "pppoeUser":
		cfg.PPPoEUser = val
	case "pppoePassword":
		cfg.PPPoEPassword = val
	case "emailUser":
		cfg.EmailUser = val
	case "emailPassword":
		cfg.EmailPassword = val
	case "emailHost":
		cfg.EmailHost = val
	case "sshPort":
		cfg.SSHPort = val
	case "wwwPort":
		cfg.WWWPort = val
	case "winboxPort":
		cfg.WinboxPort = val
	case "adminUser":
		cfg.AdminUser = val
	case "adminUserPassword":
		cfg.AdminUserPassword = val
	case "dnsServer":
		cfg.DNSServer = val
	case "brName":
		cfg.BrName = val
	case "poolName":
		cfg.PoolName = val
	case "pppoeName":
		cfg.PPPoEName = val
	}
}

func unquoteBashScalar(s string) string {
	if len(s) >= 2 {
		if (s[0] == '"' && s[len(s)-1] == '"') || (s[0] == '\'' && s[len(s)-1] == '\'') {
			return s[1 : len(s)-1]
		}
	}
	return s
}

func appendMappingItems(dst *[]PortMapping, chunk string, lineNo int) error {
	// Strip trailing inline comment outside quotes if any, then parse quoted entries or raw entry.
	chunk = strings.TrimSpace(chunk)
	if chunk == "" || strings.HasPrefix(chunk, "#") {
		return nil
	}
	if strings.HasPrefix(chunk, "\"") || strings.HasPrefix(chunk, "'") {
		quote := chunk[0]
		end := strings.IndexByte(chunk[1:], quote)
		if end < 0 {
			return fmt.Errorf("第 %d 行 mapping 引号未闭合: %s", lineNo, chunk)
		}
		entry := chunk[1 : 1+end]
		m, err := parseMappingEntry(entry, lineNo)
		if err != nil {
			return err
		}
		*dst = append(*dst, m)
		return nil
	}

	m, err := parseMappingEntry(chunk, lineNo)
	if err != nil {
		return err
	}
	*dst = append(*dst, m)
	return nil
}

func parseMappingEntry(entry string, lineNo int) (PortMapping, error) {
	parts := strings.Split(entry, "|")
	if len(parts) < 3 {
		return PortMapping{}, fmt.Errorf("第 %d 行 mapping 格式无效 (至少需要 protocol|dstPort|toAddresses): %q", lineNo, entry)
	}
	get := func(idx int) string {
		if idx >= len(parts) {
			return ""
		}
		return strings.TrimSpace(parts[idx])
	}
	m := PortMapping{
		Protocol:    get(0),
		DstPort:     get(1),
		ToAddresses: get(2),
		ToPorts:     get(3),
		Comment:     get(4),
		SrcAddress:  get(5),
	}
	if m.Protocol == "" || m.DstPort == "" || m.ToAddresses == "" {
		return PortMapping{}, fmt.Errorf("第 %d 行 mapping 缺少 protocol/dstPort/toAddresses: %q", lineNo, entry)
	}
	return m, nil
}

// RenderUpdatedConfig updates port-mapping keys and mappings=(...) in orig (or renders a fresh config).
func RenderUpdatedConfig(orig string, pm PortMappingConfig) string {
	scalarUpdates := []struct {
		key string
		val string
	}{
		{"gateway", pm.Gateway},
		{"subnet", pm.Subnet},
		{"bridge", pm.Bridge},
		{"wan", pm.WAN},
		{"dynWanTag", pm.DynWanTag},
		{"hairpinTag", pm.HairpinTag},
		{"addressList", pm.AddressList},
	}

	mappingsBlock := renderMappingsBlock(pm.Mappings)

	if strings.TrimSpace(orig) == "" {
		var b strings.Builder
		for _, kv := range scalarUpdates {
			if kv.val != "" {
				b.WriteString(kv.key)
				b.WriteByte('=')
				b.WriteString(kv.val)
				b.WriteByte('\n')
			}
		}
		b.WriteString("\n# format\n")
		b.WriteString("# \"protocol|dstPort|toAddresses|toPorts|comment|srcAddress\"\n")
		b.WriteString(mappingsBlock)
		b.WriteByte('\n')
		return b.String()
	}

	updateMap := make(map[string]string, len(scalarUpdates))
	seen := make(map[string]bool, len(scalarUpdates))
	for _, kv := range scalarUpdates {
		updateMap[kv.key] = kv.val
	}

	lines := strings.Split(strings.ReplaceAll(orig, "\r\n", "\n"), "\n")
	var out []string
	inMappings := false
	replacedMappings := false

	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if inMappings {
			if strings.Contains(trimmed, ")") {
				inMappings = false
			}
			continue
		}
		if strings.HasPrefix(trimmed, "mappings=(") || strings.HasPrefix(trimmed, "mappings =(") || strings.HasPrefix(trimmed, "mappings = (") {
			if !strings.Contains(trimmed, ")") {
				inMappings = true
			}
			out = append(out, strings.Split(mappingsBlock, "\n")...)
			replacedMappings = true
			continue
		}
		if trimmed != "" && !strings.HasPrefix(trimmed, "#") {
			if eq := strings.IndexByte(trimmed, '='); eq > 0 {
				k := strings.TrimSpace(trimmed[:eq])
				if newVal, ok := updateMap[k]; ok {
					seen[k] = true
					if newVal == "" {
						// Keep empty assignment only if it wasn't cleared, or drop? Keep key= if present.
						out = append(out, k+"=")
					} else {
						out = append(out, k+"="+newVal)
					}
					continue
				}
			}
		}
		out = append(out, line)
	}

	// Insert missing non-empty keys right before mappings=( or at top.
	var missing []string
	for _, kv := range scalarUpdates {
		if !seen[kv.key] && kv.val != "" {
			missing = append(missing, kv.key+"="+kv.val)
		}
	}
	if len(missing) > 0 {
		out = append(missing, out...)
	}
	if !replacedMappings {
		if len(out) > 0 && out[len(out)-1] != "" {
			out = append(out, "")
		}
		out = append(out, strings.Split(mappingsBlock, "\n")...)
	}

	rendered := strings.Join(out, "\n")
	if !strings.HasSuffix(rendered, "\n") {
		rendered += "\n"
	}
	return rendered
}

func renderMappingsBlock(mappings []PortMapping) string {
	var b strings.Builder
	b.WriteString("mappings=(\n")
	for _, m := range mappings {
		line := formatMappingLine(m)
		b.WriteByte('"')
		b.WriteString(line)
		b.WriteString("\"\n")
	}
	b.WriteByte(')')
	return b.String()
}

func formatMappingLine(m PortMapping) string {
	protocol := strings.TrimSpace(m.Protocol)
	dstPort := strings.TrimSpace(m.DstPort)
	toAddr := strings.TrimSpace(m.ToAddresses)
	toPorts := strings.TrimSpace(m.ToPorts)
	comment := strings.TrimSpace(m.Comment)
	srcAddr := strings.TrimSpace(m.SrcAddress)

	if srcAddr != "" {
		return strings.Join([]string{protocol, dstPort, toAddr, toPorts, comment, srcAddr}, "|")
	}
	return strings.Join([]string{protocol, dstPort, toAddr, toPorts, comment}, "|")
}
