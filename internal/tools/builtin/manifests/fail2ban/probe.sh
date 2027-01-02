# shellcheck shell=sh
# 只读探测，由 ops-studio 运行。ok_set、ok_row 由 ops-studio 提供，读不到的值不输出。

marker='Managed by fail2ban-manager.sh'
managed_files=/etc/fail2ban/jail.d/f2bm-

if ! command -v fail2ban-client >/dev/null 2>&1; then
    ok_set installed false
    exit 0
fi
ok_set installed true

# 控制接口只对 root 开放，能回应就是在运行。普通用户只能看服务或进程，读不到后面的内容。
active=
if fail2ban-client ping >/dev/null 2>&1; then
    running=true
    active=$(fail2ban-client status | sed -n 's/.*Jail list:[[:space:]]*//p' | tr -d ' ' | tr ',' '\n')
elif [ "$(id -u)" -eq 0 ]; then
    running=false
elif [ -d /run/systemd/system ]; then
    if systemctl is-active --quiet fail2ban; then running=true; else running=false; fi
else
    running=false
    for name in /proc/[0-9]*/comm; do
        if read -r comm <"$name" 2>/dev/null && [ "$comm" = fail2ban-server ]; then
            running=true
        fi
    done
fi
ok_set running "$running"
if [ "$running" = true ] && [ "$(id -u)" -ne 0 ]; then
    exit 0
fi

# configured JAIL: 输出管理脚本写的启用状态，不是由它创建的 jail 返回失败。
configured() {
    grep -Fqs "$marker" "$managed_files$1.local" || return 1
    awk -F= '{ key = $1; gsub(/[ \t]/, "", key) }
        key == "enabled" { value = $2; gsub(/[ \t\r]/, "", value) }
        END { print (value == "true" ? "true" : "false") }' "$managed_files$1.local"
}

count=0
banned_total=0
for jail in $active; do
    status=$(fail2ban-client status "$jail" 2>/dev/null) || continue
    field() {
        printf '%s\n' "$status" | sed -n "s/.*$1:[[:space:]]*//p"
    }
    if enabled=$(configured "$jail"); then managed=true; else enabled=true managed=false; fi
    banned=$(field 'Currently banned')
    count=$((count + 1))
    banned_total=$((banned_total + banned))
    ok_row jails "$jail" true "$enabled" "$(field 'Currently failed')" "$(field 'Total failed')" \
        "$banned" "$(field 'Total banned')" "$managed"
    for ip in $(field 'Banned IP list'); do
        ok_row banned "$jail" "$ip"
    done
done
if [ "$running" = true ]; then
    ok_set jails "$count"
    ok_set banned "$banned_total"
fi

# 停用的 jail 不在 fail2ban-client 的结果里，从管理脚本的配置文件中列出。
for file in "$managed_files"*.local; do
    [ -e "$file" ] || continue
    jail=${file#"$managed_files"}
    jail=${jail%.local}
    if ! printf '%s\n' "$active" | grep -Fqx -- "$jail" && enabled=$(configured "$jail"); then
        ok_row jails "$jail" false "$enabled" '' '' '' '' true
    fi
done
