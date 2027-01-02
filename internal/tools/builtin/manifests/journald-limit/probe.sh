# shellcheck shell=sh
# 只读探测，由 ops-studio 运行。ok_set 由 ops-studio 提供，读不到的值不输出。

dropin=/etc/systemd/journald.conf.d/99-limit.conf

# 按生效顺序输出全部配置，同一项以最后一次为准。
effective_config() {
    systemd-analyze cat-config systemd/journald.conf 2>/dev/null && return
    cat /etc/systemd/journald.conf /etc/systemd/journald.conf.d/*.conf 2>/dev/null
}

config=$(effective_config)

report() {
    value=$(printf '%s\n' "$config" | awk -F= -v key="$2" '
        { name = $1; gsub(/[ \t]/, "", name) }
        name == key { value = substr($0, index($0, "=") + 1); gsub(/^[ \t]+|[ \t\r]+$/, "", value) }
        END { print value }')
    if [ -n "$value" ]; then
        ok_set "$1" "$value"
    fi
}

# 有配置文件读不到时，结果可能不是真正生效的值，不输出。
readable=true
for path in /etc/systemd/journald.conf "${dropin%/*}" "${dropin%/*}"/*.conf; do
    if [ -e "$path" ] && { [ ! -r "$path" ] || { [ -d "$path" ] && [ ! -x "$path" ]; }; }; then
        readable=false
    fi
done

if [ "$readable" = true ]; then
    report max_use SystemMaxUse
    report max_file_size SystemMaxFileSize
    report keep_free SystemKeepFree
    report retention MaxRetentionSec
    report runtime_max_use RuntimeMaxUse
    if grep -qs 'Managed by tools/journald-limit.sh' "$dropin"; then
        ok_set managed true
    else
        ok_set managed false
    fi
fi

if [ -d /run/systemd/system ]; then
    ok_set systemd true
else
    ok_set systemd false
fi

# 有目录读不到时 du 返回错误，此时不输出不完整的数字。
set --
for dir in /var/log/journal /run/log/journal; do
    if [ -d "$dir" ]; then
        set -- "$@" "$dir"
    fi
done
if [ "$#" -eq 0 ]; then
    ok_set disk_bytes 0
elif usage=$(du -sk "$@" 2>/dev/null); then
    ok_set disk_bytes "$(printf '%s\n' "$usage" | awk '{ sum += $1 } END { printf "%.0f", sum * 1024 }')"
fi
