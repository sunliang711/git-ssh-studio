package ros

import (
	"fmt"
	"strings"
)

const portMappingCleanupHeader = `use the forllowing to remove all rules(numbers: from index len-1 to 1 ) except masquerade srcnat(number 0)

-------------------------------------------------------------------------------------------------------------------------------------------
:local len [:len [/ip firewall nat find]];:put $len;for counter from=($len-1) to=1 step=-1 do={/ip firewall nat remove numbers=$counter}
-------------------------------------------------------------------------------------------------------------------------------------------

`

// GeneratePortMapping produces the RouterOS NAT rules script equivalent to portMapping.sh.
func GeneratePortMapping(cfg PortMappingConfig) (*PortMappingResult, error) {
	return GeneratePortMappingWithOptions(cfg, true)
}

// GeneratePortMappingWithOptions produces NAT rules with an optional cleanup header.
func GeneratePortMappingWithOptions(cfg PortMappingConfig, includeHeader bool) (*PortMappingResult, error) {
	subnet := strings.TrimSpace(cfg.Subnet)
	bridge := strings.TrimSpace(cfg.Bridge)
	addressList := strings.TrimSpace(cfg.AddressList)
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
		b.WriteString(portMappingCleanupHeader)
	}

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

		hairpinComment := comment
		if hairpinTag != "" {
			if hairpinComment != "" {
				hairpinComment = comment + " " + hairpinTag
			} else {
				hairpinComment = hairpinTag
			}
		}

		b.WriteByte('#')
		b.WriteString(comment)
		b.WriteByte('\n')

		if strings.ContainsAny(toPorts, ",-") {
			fmt.Fprintf(&b, "/ip firewall nat add chain=dstnat action=dst-nat protocol=%s dst-address-list=%s%s dst-port=%s to-addresses=%s comment=%q\n",
				protocol, addressList, srcAddressArg, dstPort, toAddresses, comment)
			fmt.Fprintf(&b, "/ip firewall nat add chain=srcnat action=masquerade protocol=%s src-address=%s out-interface=%s dst-address=%s dst-port=%s comment=%q\n\n",
				protocol, subnet, bridge, toAddresses, dstPort, hairpinComment)
		} else {
			fmt.Fprintf(&b, "/ip firewall nat add chain=dstnat action=dst-nat protocol=%s dst-address-list=%s%s dst-port=%s to-addresses=%s to-ports=%s comment=%q\n",
				protocol, addressList, srcAddressArg, dstPort, toAddresses, toPorts, comment)
			fmt.Fprintf(&b, "/ip firewall nat add chain=srcnat action=masquerade protocol=%s src-address=%s out-interface=%s dst-address=%s dst-port=%s comment=%q\n\n",
				protocol, subnet, bridge, toAddresses, toPorts, hairpinComment)
		}
	}

	return &PortMappingResult{
		RuleCount: len(cfg.Mappings),
		Script:    b.String(),
	}, nil
}
