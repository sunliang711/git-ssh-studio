package ros

import (
	"fmt"
	"net/netip"
	"regexp"
	"strings"
)

func appendCommentTag(comment, tag string) string {
	if tag == "" {
		return comment
	}
	if comment == "" {
		return tag
	}
	return comment + " " + tag
}

func rosCommentSuffixRegex(tag string) (string, error) {
	return QuoteROS(regexp.QuoteMeta(tag) + "$")
}

func writePortMappingCleanupHeader(b *strings.Builder, addressList, dynWanTag, hairpinTag string) error {
	b.WriteString("# 仅清理本工具生成的端口映射规则（不影响 WAN masquerade 及其他手工规则）\n")
	if dynWanTag != "" {
		re, err := rosCommentSuffixRegex(dynWanTag)
		if err != nil {
			return fmt.Errorf("dynWanTag 包含非法字符: %w", err)
		}
		fmt.Fprintf(b, "/ip firewall nat remove [find chain=dstnat action=dst-nat comment~%s]\n", re)
	} else {
		qAddrList, err := QuoteROS(addressList)
		if err != nil {
			return fmt.Errorf("addressList 包含非法字符: %w", err)
		}
		fmt.Fprintf(b, "/ip firewall nat remove [find chain=dstnat action=dst-nat dst-address-list=%s]\n", qAddrList)
	}

	if hairpinTag != "" {
		re, err := rosCommentSuffixRegex(hairpinTag)
		if err != nil {
			return fmt.Errorf("hairpinTag 包含非法字符: %w", err)
		}
		fmt.Fprintf(b, "/ip firewall nat remove [find chain=srcnat action=masquerade comment~%s]\n", re)
	} else {
		b.WriteString("# hairpinTag 为空，已跳过回流规则自动清理（避免误删其他 masquerade 规则）\n")
	}
	b.WriteByte('\n')
	return nil
}

// GeneratePortMapping produces the RouterOS NAT rules script equivalent to portMapping.sh.
func GeneratePortMapping(cfg PortMappingConfig) (*PortMappingResult, error) {
	return GeneratePortMappingWithOptions(cfg, true)
}

// GeneratePortMappingWithOptions produces NAT rules with an optional tag-based cleanup header.
func GeneratePortMappingWithOptions(cfg PortMappingConfig, includeHeader bool) (*PortMappingResult, error) {
	subnet := strings.TrimSpace(cfg.Subnet)
	bridge := strings.TrimSpace(cfg.Bridge)
	addressList := strings.TrimSpace(cfg.AddressList)
	dynWanTag := strings.TrimSpace(cfg.DynWanTag)
	hairpinTag := strings.TrimSpace(cfg.HairpinTag)

	if subnet == "" {
		return nil, fmt.Errorf("缺少 subnet 配置 (例如 10.1.1.0/24)")
	}
	if bridge == "" {
		return nil, fmt.Errorf("缺少 bridge 配置 (例如 br-lan)")
	}
	if addressList == "" {
		return nil, fmt.Errorf("缺少 addressList 配置 (例如 pub_ip)")
	}

	var b strings.Builder
	if includeHeader {
		if err := writePortMappingCleanupHeader(&b, addressList, dynWanTag, hairpinTag); err != nil {
			return nil, err
		}
	}

	subnetPfx, subnetErr := netip.ParsePrefix(subnet)
	hasSubnetPfx := subnetErr == nil && subnetPfx.Addr().Is4()
	needsGenericHairpin := false

	for i, m := range cfg.Mappings {
		protocol := strings.TrimSpace(m.Protocol)
		dstPort := strings.TrimSpace(m.DstPort)
		toAddresses := strings.TrimSpace(m.ToAddresses)
		toPorts := strings.TrimSpace(m.ToPorts)
		comment := strings.TrimSpace(m.Comment)
		srcAddress := strings.TrimSpace(m.SrcAddress)

		if protocol == "" || dstPort == "" || toAddresses == "" {
			return nil, fmt.Errorf("第 %d 条映射缺少 protocol、dstPort 或 toAddresses", i+1)
		}
		if strings.ContainsAny(protocol+dstPort+toAddresses+toPorts+srcAddress, "\r\n") {
			return nil, fmt.Errorf("第 %d 条映射包含非法换行符", i+1)
		}
		if toPorts == "" {
			toPorts = dstPort
		}

		srcAddressArg := ""
		if srcAddress != "" {
			srcAddressArg = " src-address=" + srcAddress
		}

		qDnatComment, err := QuoteROS(appendCommentTag(comment, dynWanTag))
		if err != nil {
			return nil, fmt.Errorf("第 %d 条映射 comment 包含非法换行符", i+1)
		}

		b.WriteByte('#')
		b.WriteString(comment)
		b.WriteByte('\n')

		isPortRange := strings.ContainsAny(toPorts, ",-")
		if isPortRange {
			fmt.Fprintf(&b, "/ip firewall nat add chain=dstnat action=dst-nat protocol=%s dst-address-list=%s%s dst-port=%s to-addresses=%s comment=%s\n",
				protocol, addressList, srcAddressArg, dstPort, toAddresses, qDnatComment)
		} else {
			fmt.Fprintf(&b, "/ip firewall nat add chain=dstnat action=dst-nat protocol=%s dst-address-list=%s%s dst-port=%s to-addresses=%s to-ports=%s comment=%s\n",
				protocol, addressList, srcAddressArg, dstPort, toAddresses, toPorts, qDnatComment)
		}

		// Targets outside subnet cannot match the single intra-subnet generic hairpin rule.
		toAddr, toErr := netip.ParseAddr(toAddresses)
		if hasSubnetPfx && (toErr != nil || !toAddr.Is4() || !subnetPfx.Contains(toAddr)) {
			qHairpinComment, err := QuoteROS(appendCommentTag(comment, hairpinTag))
			if err != nil {
				return nil, fmt.Errorf("第 %d 条映射 comment 包含非法换行符", i+1)
			}
			hairpinDstPort := toPorts
			if isPortRange {
				hairpinDstPort = dstPort
			}
			fmt.Fprintf(&b, "/ip firewall nat add chain=srcnat action=masquerade protocol=%s src-address=%s out-interface=%s dst-address=%s dst-port=%s comment=%s\n",
				protocol, subnet, bridge, toAddresses, hairpinDstPort, qHairpinComment)
		} else {
			needsGenericHairpin = true
		}
		b.WriteByte('\n')
	}

	if needsGenericHairpin {
		genericTag := hairpinTag
		if genericTag == "" {
			genericTag = "pm-hairpin"
		}
		qGenericComment, err := QuoteROS(genericTag)
		if err != nil {
			return nil, fmt.Errorf("hairpinTag 包含非法换行符: %w", err)
		}
		b.WriteString("# 通用 Hairpin NAT（同网段内网回流共用此一条规则）\n")
		fmt.Fprintf(&b, "/ip firewall nat add chain=srcnat action=masquerade src-address=%s dst-address=%s out-interface=%s comment=%s\n",
			subnet, subnet, bridge, qGenericComment)
	}

	return &PortMappingResult{
		RuleCount: len(cfg.Mappings),
		Script:    b.String(),
	}, nil
}
