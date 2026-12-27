package ros

import (
	"fmt"
	"strings"
)

const cfDDNSScriptPolicy = "ftp,reboot,read,write,policy,test,password,sniff,sensitive,romon"

// cfDDNSScriptFlags lets PPP profile on-up run the DDNS scripts: since RouterOS 7.25 on-up runs with
// limited permissions and calling a script that needs more fails with "not enough permissions (9)".
const cfDDNSScriptFlags = "dont-require-permissions=yes policy=" + cfDDNSScriptPolicy

func effectiveEmailFrom(cfg SetupConfig) string {
	if s := strings.TrimSpace(cfg.EmailFrom); s != "" {
		return s
	}
	return strings.TrimSpace(cfg.EmailUser)
}

func effectiveBackupEmailTo(cfg SetupConfig) string {
	if s := strings.TrimSpace(cfg.BackupEmailTo); s != "" {
		return s
	}
	return effectiveEmailFrom(cfg)
}

func effectiveCFDDNSV4Interface(cfg SetupConfig) string {
	if s := strings.TrimSpace(cfg.CFDDNSV4Interface); s != "" {
		return s
	}
	return effectiveWanOutInterface(cfg)
}

func effectiveCFDDNSV6Interface(cfg SetupConfig) string {
	if s := strings.TrimSpace(cfg.CFDDNSV6Interface); s != "" {
		return s
	}
	return cfg.BrName
}

func buildBackupBlock(cfg SetupConfig, cleanupExisting bool) (string, error) {
	emailTo := effectiveBackupEmailTo(cfg)
	if emailTo == "" {
		return "", fmt.Errorf("自动备份缺少收件邮箱: 请填写 backupEmailTo 或 emailUser")
	}
	prefix := strings.TrimSpace(cfg.BackupPrefix)
	if prefix == "" {
		prefix = "ROS-Backup-"
	}
	interval := strings.TrimSpace(cfg.BackupInterval)
	if interval == "" {
		interval = "3d"
	}
	if strings.ContainsAny(interval, " \t\n\r\"") {
		return "", fmt.Errorf("无效的备份周期 backupInterval: %q", interval)
	}
	if cfg.BackupEncrypt && cfg.BackupPassword == "" {
		return "", fmt.Errorf("已开启 .backup 加密，缺少 backupPassword")
	}

	qEmailTo, err := QuoteROS(emailTo)
	if err != nil {
		return "", err
	}
	qPrefix, err := QuoteROS(prefix)
	if err != nil {
		return "", err
	}
	qBackupPass := ""
	if cfg.BackupEncrypt {
		qBackupPass, err = QuoteROS(cfg.BackupPassword)
		if err != nil {
			return "", err
		}
	}

	includeRSC := BoolOr(cfg.BackupIncludeRSC, true)

	var src strings.Builder
	fmt.Fprintf(&src, ":local SendEmailTo %s\n", qEmailTo)
	fmt.Fprintf(&src, ":local Themes %s\n", qPrefix)
	src.WriteString(":local date [/system clock get date]\n")
	src.WriteString(":local year [:pick $date 0 4]\n")
	src.WriteString(":local month [:pick $date 5 7]\n")
	src.WriteString(":local day [:pick $date 8 10]\n")
	src.WriteString(":local datestr ($year . $month . $day)\n")
	src.WriteString(":local backupName ($Themes . $datestr)\n")
	src.WriteString(":local backupFile ($backupName . \".backup\")\n")
	if includeRSC {
		src.WriteString(":local exportFile ($backupName . \".rsc\")\n")
	}
	src.WriteString("\n")
	if cfg.BackupEncrypt {
		fmt.Fprintf(&src, "/system backup save name=$backupName password=%s\n", qBackupPass)
	} else {
		src.WriteString("/system backup save dont-encrypt=yes name=$backupName\n")
	}
	if includeRSC {
		src.WriteString("/export show-sensitive file=$backupName\n")
	}
	src.WriteString(":delay 5s\n\n")
	if includeRSC {
		src.WriteString("/tool e-mail send to=$SendEmailTo subject=$backupName body=$backupName file=($backupFile . \",\" . $exportFile)\n")
	} else {
		src.WriteString("/tool e-mail send to=$SendEmailTo subject=$backupName body=$backupName file=$backupFile\n")
	}
	src.WriteString(":delay 3s\n\n")
	src.WriteString("/file remove [find name=$backupFile]\n")
	if includeRSC {
		src.WriteString("/file remove [find name=$exportFile]\n")
	}
	src.WriteString(":log info (\"ros backup done: \" . $backupName)\n")

	qSource, err := quoteROSMultiline(src.String())
	if err != nil {
		return "", err
	}

	var b strings.Builder
	if cleanupExisting {
		b.WriteString(`/system scheduler remove [find name="ros-backup"]` + "\n")
		b.WriteString(`/system script remove [find name="ros-backup"]` + "\n")
	}
	fmt.Fprintf(&b, "/system script add name=\"ros-backup\" policy=%s source=%s\n", cfDDNSScriptPolicy, qSource)
	fmt.Fprintf(&b, "/system scheduler add name=\"ros-backup\" interval=%s start-time=startup on-event=\"/system script run \\\"ros-backup\\\"\" comment=\"ros backup\"\n", interval)
	return b.String(), nil
}

func quoteROSMultiline(value string) (string, error) {
	replacer := strings.NewReplacer(
		`\`, `\\`,
		`"`, `\"`,
		`$`, `\$`,
		"\r\n", `\n`,
		"\n", `\n`,
	)
	return `"` + replacer.Replace(value) + `"`, nil
}

func buildCFDDNSBlock(cfg SetupConfig, cleanupExisting bool) (string, error) {
	domain := strings.TrimSpace(cfg.CFDDNSDomain)
	if domain == "" {
		return "", fmt.Errorf("Cloudflare DDNS 缺少必填项: cfDdnsDomain")
	}
	recV4 := BoolOr(cfg.CFDDNSRecordV4, true)
	recV6 := BoolOr(cfg.CFDDNSRecordV6, true)
	if !recV4 && !recV6 {
		return "", fmt.Errorf("Cloudflare DDNS 至少需启用 IPv4 (A) 或 IPv6 (AAAA) 之一")
	}
	ttl := cfg.CFDDNSTTL
	if ttl <= 0 {
		ttl = 300
	}
	if ttl != 1 && (ttl < 60 || ttl > 86400) {
		return "", fmt.Errorf("cfDdnsTTL 必须是 1（自动）或 60-86400 秒: %d", ttl)
	}
	fastInterval := strings.TrimSpace(cfg.CFDDNSFastInterval)
	if fastInterval == "" {
		fastInterval = "2m"
	}
	syncInterval := strings.TrimSpace(cfg.CFDDNSSyncInterval)
	if syncInterval == "" {
		syncInterval = "1d"
	}
	for _, iv := range []struct{ name, val string }{
		{"cfDdnsFastInterval", fastInterval},
		{"cfDdnsSyncInterval", syncInterval},
	} {
		if strings.ContainsAny(iv.val, " \t\n\r\"") {
			return "", fmt.Errorf("无效的时间间隔 %s: %q", iv.name, iv.val)
		}
	}

	zoneID := strings.TrimSpace(cfg.CFDDNSZoneID)
	if zoneID == "" {
		zoneID = "<YOUR_ZONE_ID>"
	}
	token := cfg.CFDDNSToken
	if token == "" {
		token = "<YOUR_CF_API_TOKEN>"
	}

	title := strings.TrimSpace(cfg.CFDDNSTitle)
	if title == "" {
		title = "[RouterOS]"
	}
	v4Iface := effectiveCFDDNSV4Interface(cfg)
	v6Iface := effectiveCFDDNSV6Interface(cfg)
	v4Cache := strings.TrimSpace(cfg.CFDDNSV4CacheList)
	if v4Cache == "" {
		v4Cache = "pub_ip_cf"
	}
	v6Cache := strings.TrimSpace(cfg.CFDDNSV6CacheList)
	if v6Cache == "" {
		v6Cache = "pub_ipv6_cf"
	}
	v4Pub := ""
	if BoolOr(cfg.CFDDNSSyncPubIP, true) {
		v4Pub = strings.TrimSpace(cfg.CFDDNSV4PubList)
		if v4Pub == "" {
			v4Pub = "pub_ip"
		}
	}
	v6Pool := ""
	if v6Iface == cfg.BrName && strings.TrimSpace(cfg.IPv6PoolName) != "" {
		v6Pool = strings.TrimSpace(cfg.IPv6PoolName)
	}
	emailTo := strings.TrimSpace(cfg.CFDDNSMailTo)

	qZoneID, err := QuoteROS(zoneID)
	if err != nil {
		return "", err
	}
	qToken, err := QuoteROS(token)
	if err != nil {
		return "", err
	}

	envSrc := fmt.Sprintf(":global \"cfDdnsZoneId\" %s\n:global \"cfDdnsToken\" %s\n", qZoneID, qToken)
	qEnvSrc, err := quoteROSMultiline(envSrc)
	if err != nil {
		return "", err
	}

	var b strings.Builder
	if cleanupExisting {
		b.WriteString(`/system scheduler remove [find name~"^(init-ddns-cf-vars|ddns-cf-fast|ddns-cf-sync)\$"]` + "\n")
		b.WriteString(`/system script remove [find name~"^(cf-ddns-env|ddns-cf-core|ddns-cf-fast|ddns-cf-sync|ddns-cf4-fast|ddns-cf6-fast|ddns-cf4-sync|ddns-cf6-sync)\$"]` + "\n")
	}

	// 1. 凭据环境变量脚本 + 开机初始化
	fmt.Fprintf(&b, "/system script add name=\"cf-ddns-env\" %s source=%s\n", cfDDNSScriptFlags, qEnvSrc)
	fmt.Fprintf(&b, "/system scheduler add name=\"init-ddns-cf-vars\" start-time=startup on-event=\"/system script run \\\"cf-ddns-env\\\"\" policy=%s comment=\"cf ddns env init\"\n", cfDDNSScriptPolicy)
	b.WriteString("/system script run \"cf-ddns-env\"\n")

	// 2. 唯一核心函数脚本 ddns-cf-core（注册全局函数 $cfDdnsRun，每次运行都从 cf-ddns-env 重新加载凭据）
	coreSrc, err := renderCFDDNSCoreScript(cfDDNSScriptParams{
		Domain:    domain,
		EmailTo:   emailTo,
		Title:     title,
		TTL:       ttl,
		Proxied:   cfg.CFDDNSProxied,
		V4Iface:   v4Iface,
		V6Iface:   v6Iface,
		V6Pool:    v6Pool,
		V4Cache:   v4Cache,
		V6Cache:   v6Cache,
		V4PubList: v4Pub,
	})
	if err != nil {
		return "", err
	}
	qCoreSrc, err := quoteROSMultiline(coreSrc)
	if err != nil {
		return "", err
	}
	fmt.Fprintf(&b, "/system script add name=\"ddns-cf-core\" %s source=%s\n", cfDDNSScriptFlags, qCoreSrc)
	b.WriteString("/system script run \"ddns-cf-core\"\n")

	// 3. 两个极短手工/定时触发脚本（ddns-cf-fast / ddns-cf-sync）
	for _, trigger := range []struct {
		name     string
		mode     string
		useCache bool
	}{
		{"ddns-cf-fast", "fast", true},
		{"ddns-cf-sync", "sync", false},
	} {
		trigSrc := buildCFDDNSTriggerScript(recV4, recV6, trigger.mode, trigger.useCache)
		qTrigSrc, err := quoteROSMultiline(trigSrc)
		if err != nil {
			return "", err
		}
		fmt.Fprintf(&b, "/system script add name=%q %s source=%s\n", trigger.name, cfDDNSScriptFlags, qTrigSrc)
	}

	// 4. 定时兜底任务（fast 默认 2m 检查缓存，sync 每日 03:00:00 全量校准）
	fmt.Fprintf(&b, "/system scheduler add name=\"ddns-cf-fast\" interval=%s start-time=startup on-event=\"/system script run \\\"ddns-cf-fast\\\"\" policy=%s comment=\"cf ddns fast cache check\"\n", fastInterval, cfDDNSScriptPolicy)
	fmt.Fprintf(&b, "/system scheduler add name=\"ddns-cf-sync\" interval=%s start-time=03:00:00 on-event=\"/system script run \\\"ddns-cf-sync\\\"\" policy=%s comment=\"cf ddns daily sync\"\n", syncInterval, cfDDNSScriptPolicy)

	// 5. PPPoE 重拨秒级更新（仅 PPPoE 模式且开启时挂载专用 profile 的 on-up）
	if cfg.WanMode == WanModePPPoE && BoolOr(cfg.CFDDNSPPPOnUp, true) {
		qPPPoEName, err := QuoteROS(cfg.PPPoEName)
		if err != nil {
			return "", err
		}
		onUpSrc := ":delay 5s\n/system script run \"ddns-cf-fast\""
		qOnUpSrc, err := quoteROSMultiline(onUpSrc)
		if err != nil {
			return "", err
		}
		b.WriteString(`{ :if ([:len [/ppp profile find name="pppoe-cf-ddns"]] = 0) do={ /ppp profile add name="pppoe-cf-ddns" change-tcp-mss=yes } }` + "\n")
		fmt.Fprintf(&b, "/ppp profile set [find name=\"pppoe-cf-ddns\"] change-tcp-mss=yes on-up=%s\n", qOnUpSrc)
		fmt.Fprintf(&b, `{ :local p [/interface pppoe-client find name=%s]; :if ([:len $p] > 0 && [/interface pppoe-client get ($p->0) profile] != "pppoe-cf-ddns") do={ /interface pppoe-client set ($p->0) profile="pppoe-cf-ddns" } }`+"\n", qPPPoEName)
	} else if cleanupExisting {
		b.WriteString(`/ppp profile set [find name="pppoe-cf-ddns"] on-up=""` + "\n")
	}
	return b.String(), nil
}

func buildCFDDNSTriggerScript(recV4, recV6 bool, mode string, useCache bool) string {
	useCacheStr := "false"
	if useCache {
		useCacheStr = "true"
	}
	var b strings.Builder
	// Globals are scoped per RouterOS user and on-up may not read /system script environment, so reload
	// the function on every run instead of probing for (or trusting) a previously registered copy.
	b.WriteString("/system script run \"ddns-cf-core\"\n:global cfDdnsRun\n")
	if recV4 {
		fmt.Fprintf(&b, ":do {\n  $cfDdnsRun \"A\" %s\n} on-error={\n  :log warning \"CF DDNS %s IPv4 failed\"\n}\n", useCacheStr, mode)
	}
	if recV4 && recV6 {
		b.WriteString(":delay 5s\n")
	}
	if recV6 {
		fmt.Fprintf(&b, ":do {\n  $cfDdnsRun \"AAAA\" %s\n} on-error={\n  :log warning \"CF DDNS %s IPv6 failed\"\n}\n", useCacheStr, mode)
	}
	return b.String()
}

type cfDDNSScriptParams struct {
	Domain    string
	EmailTo   string
	Title     string
	TTL       int
	Proxied   bool
	V4Iface   string
	V6Iface   string
	V6Pool    string
	V4Cache   string
	V6Cache   string
	V4PubList string
}

func renderCFDDNSCoreScript(p cfDDNSScriptParams) (string, error) {
	qDomain, err := QuoteROS(p.Domain)
	if err != nil {
		return "", err
	}
	qEmailTo, err := QuoteROS(p.EmailTo)
	if err != nil {
		return "", err
	}
	qTitle, err := QuoteROS(p.Title)
	if err != nil {
		return "", err
	}
	qV4Iface, err := QuoteROS(p.V4Iface)
	if err != nil {
		return "", err
	}
	qV6Iface, err := QuoteROS(p.V6Iface)
	if err != nil {
		return "", err
	}
	qV6Pool, err := QuoteROS(p.V6Pool)
	if err != nil {
		return "", err
	}
	qV4Cache, err := QuoteROS(p.V4Cache)
	if err != nil {
		return "", err
	}
	qV6Cache, err := QuoteROS(p.V6Cache)
	if err != nil {
		return "", err
	}
	qV4Pub, err := QuoteROS(p.V4PubList)
	if err != nil {
		return "", err
	}

	proxiedStr := "false"
	if p.Proxied {
		proxiedStr = "true"
	}

	return fmt.Sprintf(`:global cfDdnsRun do={
  :local recordType $1
  :local useCache $2
  :local domain %s
  :local emailTo %s
  :local title %s
  :local ttl %d
  :local proxied %s
  :local ipv4Interface %s
  :local ipv6Interface %s
  :local ipv6Pool %s
  :local ipv4CacheList %s
  :local ipv6CacheList %s
  :local ipv4PubList %s

  :do { /system script run "cf-ddns-env" } on-error={}
  :global cfDdnsToken
  :global cfDdnsZoneId
  :if ([:len $cfDdnsToken] = 0 || [:len $cfDdnsZoneId] = 0) do={
    :log error "CF DNS: missing cfDdnsToken or cfDdnsZoneId, check script cf-ddns-env"
    :error "abort"
  }
  :local cfToken $cfDdnsToken
  :local zoneId $cfDdnsZoneId

  :local ipVersion "IPv4"
  :local cacheList $ipv4CacheList
  :local cacheComment "Cached Public IPv4"
  :local cacheDefault "0.0.0.0"
  :if ($recordType = "AAAA") do={
    :set ipVersion "IPv6"
    :set cacheList $ipv6CacheList
    :set cacheComment "Cached Public IPv6"
    :set cacheDefault "::"
  }

  :local parseJsonStringField do={
    :local body $1
    :local field $2
    :local key ("\"" . $field . "\"")
    :local keyPos [:find $body $key]
    :if ([:typeof $keyPos] != "num") do={ :return "" }
    :local colonPos [:find $body ":" $keyPos]
    :if ([:typeof $colonPos] != "num") do={ :return "" }
    :local pos ($colonPos + 1)
    :while ($pos < [:len $body] && [:pick $body $pos ($pos + 1)] != "\"") do={ :set pos ($pos + 1) }
    :set pos ($pos + 1)
    :local endPos [:find $body "\"" $pos]
    :if ([:typeof $endPos] != "num") do={ :return "" }
    :return [:pick $body $pos $endPos]
  }

  :local sendMail do={
    :local to $1
    :local subject $2
    :local body $3
    :if ([:len $to] > 0) do={
      :do { /tool e-mail send to=$to subject=$subject body=$body } on-error={ :log warning "CF DNS mail failed" }
    }
  }

  :local ipNew ""
  :if ($recordType = "A") do={
    :local ipItems [/ip address find interface=$ipv4Interface]
    :if ([:len $ipItems] = 0) do={
      :log error ("CF DNS IPv4: cannot get IP from " . $ipv4Interface)
      :error "abort"
    }
    :local addr [:tostr [/ip address get ($ipItems->0) address]]
    :set ipNew [:pick $addr 0 [:find $addr "/"]]
  } else={
    :local ipItems
    :if ([:len $ipv6Pool] > 0) do={
      :set ipItems [/ipv6 address find where interface=$ipv6Interface and from-pool=$ipv6Pool and global and !deprecated]
    } else={
      :set ipItems [/ipv6 address find where interface=$ipv6Interface and global and !deprecated]
    }
    :if ([:len $ipItems] = 0) do={
      :log error ("CF DNS IPv6: cannot get global IPv6 from " . $ipv6Interface)
      :error "abort"
    }
    :local addr [:tostr [/ipv6 address get ($ipItems->0) address]]
    :set ipNew [:pick $addr 0 [:find $addr "/"]]
  }
  :if ([:len $ipNew] = 0) do={
    :log error ("CF DNS " . $ipVersion . ": IP is empty")
    :error "abort"
  }

  :if ($recordType = "A" && [:len $ipv4PubList] > 0 && $ipv4PubList != $ipv4CacheList) do={
    :local pubItems [/ip firewall address-list find list=$ipv4PubList]
    :if ([:len $pubItems] = 0) do={
      /ip firewall address-list add list=$ipv4PubList address=$ipNew comment="Public IPv4"
    } else={
      :local pubItem ($pubItems->0)
      :if ([:tostr [/ip firewall address-list get $pubItem address]] != $ipNew) do={
        /ip firewall address-list set $pubItem address=$ipNew
      }
    }
  }

  :local cacheItem ""
  :local ipOld ""
  :if ($recordType = "A") do={
    :local items [/ip firewall address-list find list=$cacheList comment=$cacheComment]
    :if ([:len $items] = 0) do={
      /ip firewall address-list add list=$cacheList address=$cacheDefault comment=$cacheComment
      :set items [/ip firewall address-list find list=$cacheList comment=$cacheComment]
    }
    :set cacheItem ($items->0)
    :set ipOld [:tostr [/ip firewall address-list get $cacheItem address]]
  } else={
    :local items [/ipv6 firewall address-list find list=$cacheList comment=$cacheComment]
    :if ([:len $items] = 0) do={
      /ipv6 firewall address-list add list=$cacheList address=$cacheDefault comment=$cacheComment
      :set items [/ipv6 firewall address-list find list=$cacheList comment=$cacheComment]
    }
    :set cacheItem ($items->0)
    :set ipOld [:tostr [/ipv6 firewall address-list get $cacheItem address]]
    :local sPos [:find $ipOld "/"]
    :if ([:typeof $sPos] = "num") do={ :set ipOld [:pick $ipOld 0 $sPos] }
  }

  :if ($useCache && $ipNew = $ipOld) do={
    :return ""
  }

  :local queryUrl ("https://api.cloudflare.com/client/v4/zones/" . $zoneId . "/dns_records?type=" . $recordType . "&name=" . $domain)
  :local qRes [/tool fetch url=$queryUrl http-method=get http-header-field=("Authorization: Bearer " . $cfToken) output=user as-value]
  :local qBody [:tostr ($qRes->"data")]
  :if ([:typeof [:find $qBody "\"success\":true"]] != "num") do={
    :log error ("CF DNS " . $ipVersion . ": query failed: " . $qBody)
    :error "abort"
  }

  :local payload ("{\"type\":\"" . $recordType . "\",\"name\":\"" . $domain . "\",\"content\":\"" . $ipNew . "\",\"ttl\":" . $ttl . ",\"proxied\":" . [:tostr $proxied] . "}")
  :local headers ("Authorization: Bearer " . $cfToken . ",Content-Type: application/json")
  :local changed false
  :local action "updated"
  :local oldShown $ipOld

  :if ([:typeof [:find $qBody "\"result\":[]"]] = "num") do={
    :local createUrl ("https://api.cloudflare.com/client/v4/zones/" . $zoneId . "/dns_records")
    :local cRes [/tool fetch url=$createUrl http-method=post http-header-field=$headers http-data=$payload output=user as-value]
    :local cBody [:tostr ($cRes->"data")]
    :if ([:typeof [:find $cBody "\"success\":true"]] != "num") do={
      :log error ("CF DNS " . $ipVersion . ": create failed: " . $cBody)
      :error "abort"
    }
    :set changed true
    :set action "created"
  } else={
    :local remoteIP [$parseJsonStringField $qBody "content"]
    :local recordId [$parseJsonStringField $qBody "id"]
    :if ([:len $recordId] = 0) do={
      :log error ("CF DNS " . $ipVersion . ": missing record id")
      :error "abort"
    }
    :if (!$useCache && $remoteIP = $ipNew) do={
      :if ($ipOld != $ipNew) do={
        :if ($recordType = "A") do={
          /ip firewall address-list set $cacheItem address=$ipNew
        } else={
          /ipv6 firewall address-list set $cacheItem address=$ipNew
        }
      }
      :return ""
    }
    :if ([:len $remoteIP] > 0) do={ :set oldShown $remoteIP }
    :local updateUrl ("https://api.cloudflare.com/client/v4/zones/" . $zoneId . "/dns_records/" . $recordId)
    :local uRes [/tool fetch url=$updateUrl http-method=put http-header-field=$headers http-data=$payload output=user as-value]
    :local uBody [:tostr ($uRes->"data")]
    :if ([:typeof [:find $uBody "\"success\":true"]] != "num") do={
      :log error ("CF DNS " . $ipVersion . ": update failed: " . $uBody)
      :error "abort"
    }
    :set changed true
  }

  :if ($changed) do={
    :if ($recordType = "A") do={
      /ip firewall address-list set $cacheItem address=$ipNew
    } else={
      /ipv6 firewall address-list set $cacheItem address=$ipNew
    }
    :log info ("CF DNS " . $ipVersion . ": " . $action . " " . $domain . " -> " . $ipNew)
    $sendMail $emailTo ($title . " " . $ipVersion . " DNS " . $action) ("Cloudflare " . $recordType . " " . $action . ":\nDomain: " . $domain . "\nOld: " . $oldShown . "\nNew: " . $ipNew)
  }
}
`, qDomain, qEmailTo, qTitle, p.TTL, proxiedStr, qV4Iface, qV6Iface, qV6Pool, qV4Cache, qV6Cache, qV4Pub), nil
}

func buildMgmtModeSwitchScriptBlock(cfg SetupConfig, includeIPv6, cleanupExisting bool) (string, error) {
	defaultMode := effectiveMgmtDefaultMode(cfg)
	qDefaultMode, err := QuoteROS(defaultMode)
	if err != nil {
		return "", err
	}

	renderBranch := func(mode, wlAction, bfAction string) string {
		var sb strings.Builder
		fmt.Fprintf(&sb, "  /ip firewall filter %s [find chain=input comment~\"\\\\[whitelist\\\\]\\$\"]\n", wlAction)
		fmt.Fprintf(&sb, "  /ip firewall filter %s [find chain=input comment~\"^(mgmt bruteforce|allow .* \\\\[bruteforce\\\\]\\$)\"]\n", bfAction)
		if includeIPv6 {
			fmt.Fprintf(&sb, "  /ipv6 firewall filter %s [find chain=input comment~\"\\\\[whitelist\\\\]\\$\"]\n", wlAction)
			fmt.Fprintf(&sb, "  /ipv6 firewall filter %s [find chain=input comment~\"\\\\[bruteforce\\\\]\\$\"]\n", bfAction)
		}
		fmt.Fprintf(&sb, "  :log info \"mgmt-mode: switched to %s\"\n", mode)
		return sb.String()
	}

	var src strings.Builder
	src.WriteString("# Switch mode (run in Terminal):\n")
	src.WriteString("#   :global mgmtMode \"whitelist\"; /system script run mgmt-mode\n")
	src.WriteString("#   :global mgmtMode \"bruteforce\"; /system script run mgmt-mode\n")
	src.WriteString("#   :global mgmtMode \"hybrid\"; /system script run mgmt-mode\n")
	src.WriteString(":global mgmtMode\n")
	src.WriteString(":local mode $mgmtMode\n")
	src.WriteString(":if ([:typeof $mode] = \"nothing\" || $mode = \"\") do={\n")
	src.WriteString("  :local bfEnabled [/ip firewall filter find chain=input comment~\"^(mgmt bruteforce|allow .* \\\\[bruteforce\\\\]\\$)\" disabled=no]\n")
	src.WriteString("  :if ([:len $bfEnabled] > 0) do={\n")
	src.WriteString("    :set mode \"whitelist\"\n")
	src.WriteString("  } else={\n")
	src.WriteString("    :set mode \"bruteforce\"\n")
	src.WriteString("  }\n")
	src.WriteString("  :set mgmtMode $mode\n")
	src.WriteString("}\n")
	src.WriteString(":if ($mode = \"whitelist\") do={\n")
	src.WriteString(renderBranch("whitelist", "enable", "disable"))
	src.WriteString("} else={\n")
	src.WriteString("  :if ($mode = \"bruteforce\") do={\n")
	src.WriteString(renderBranch("bruteforce", "disable", "enable"))
	src.WriteString("  } else={\n")
	src.WriteString("    :if ($mode = \"hybrid\") do={\n")
	src.WriteString(renderBranch("hybrid", "enable", "enable"))
	src.WriteString("    } else={\n")
	src.WriteString("      :log error (\"mgmt-mode: invalid mgmtMode=\" . $mode)\n")
	src.WriteString("      :error (\"invalid mgmtMode: \" . $mode)\n")
	src.WriteString("    }\n")
	src.WriteString("  }\n")
	src.WriteString("}\n")

	qSource, err := quoteROSMultiline(src.String())
	if err != nil {
		return "", err
	}

	var b strings.Builder
	if cleanupExisting {
		b.WriteString(`/system script remove [find name="mgmt-mode"]` + "\n")
	}
	fmt.Fprintf(&b, "/system script add name=\"mgmt-mode\" policy=%s comment=\"Switch WAN mgmt firewall between whitelist / bruteforce / hybrid via :global mgmtMode\" source=%s\n", cfDDNSScriptPolicy, qSource)
	fmt.Fprintf(&b, ":global mgmtMode %s\n", qDefaultMode)
	return b.String(), nil
}
