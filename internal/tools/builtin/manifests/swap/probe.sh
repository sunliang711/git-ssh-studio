# shellcheck shell=sh
# 只读探测，由 ops-studio 运行。ok_set、ok_row 由 ops-studio 提供，读不到的值不输出。

default_file=/var/swap.img
marker='# Managed by tools/linuxSwap.sh'

# meminfo KEY: 以字节输出一项。
meminfo() {
    awk -v key="$1:" '$1 == key { printf "%.0f", $2 * 1024 }' /proc/meminfo
}

total=$(meminfo SwapTotal)
if [ -n "$total" ]; then
    ok_set total "$total"
    ok_set used "$((total - $(meminfo SwapFree)))"
fi
if value=$(cat /proc/sys/vm/swappiness 2>/dev/null); then
    ok_set swappiness "$value"
fi
ok_set disk_free "$(df -Pk /var | awk 'NR == 2 { printf "%.0f", $4 * 1024 }')"
ok_set filesystem "$(df -PT /var | awk 'NR == 2 { print $2 }')"

vault=false
for name in /proc/[0-9]*/comm; do
    if read -r comm <"$name" 2>/dev/null && [ "$comm" = vault ]; then
        vault=true
    fi
done
ok_set vault "$vault"

# 每个来源一行：正在使用的取自 /proc/swaps，其余取自 fstab。
# fstab 可能用 UUID、LABEL 或 /dev/mapper 名称，先换算成真实设备再比较。
real() {
    case $1 in
        UUID=*) path=/dev/disk/by-uuid/${1#UUID=} ;;
        LABEL=*) path=/dev/disk/by-label/${1#LABEL=} ;;
        *) path=$1 ;;
    esac
    readlink -f "$path" 2>/dev/null || printf '%s\n' "$path"
}

# 读不到 fstab 时无法判断归属，不输出相关的值。
if [ ! -r /etc/fstab ]; then
    exit 0
fi
boot=$(
    previous=
    while IFS= read -r entry || [ -n "$entry" ]; do
        # shellcheck disable=SC2086
        set -f -- $entry
        set +f
        case ${1:-} in
            '' | '#'*) ;;
            *)
                if [ "${3:-}" = swap ]; then
                    if [ "$previous" = "$marker" ]; then managed=true; else managed=false; fi
                    printf '%s\t%s\n' "$(real "$1")" "$managed"
                fi
                ;;
        esac
        previous=$entry
    done </etc/fstab
)

# lookup PATH: 输出 fstab 中这个来源是否由脚本管理，没有条目时返回失败。
lookup() {
    printf '%s\n' "$boot" | awk -F '\t' -v path="$1" '$1 == path { print $2; found = 1; exit } END { exit !found }'
}

default_real=$(real "$default_file")
managed=
file_size=
others=0

# source_row PATH TYPE SIZE USED ACTIVE
source_row() {
    if row_managed=$(lookup "$(real "$1")"); then at_boot=true; else at_boot=false row_managed=false; fi
    if [ "$(real "$1")" = "$default_real" ]; then
        managed=$row_managed
        file_size=$3
    else
        others=$((others + 1))
    fi
    ok_row sources "$1" "$2" "$3" "$4" "$5" "$at_boot" "$row_managed"
}

active=$(awk 'NR > 1 { printf "%s\t%s\t%.0f\t%.0f\n", $1, $2, $3 * 1024, $4 * 1024 }' /proc/swaps 2>/dev/null)
tab=$(printf '\t')
while IFS=$tab read -r path type size used; do
    if [ -n "$path" ]; then
        source_row "$path" "$type" "$size" "$used" true
    fi
done <<LIST
$active
LIST

active_real=$(printf '%s\n' "$active" | while IFS=$tab read -r path _; do
    if [ -n "$path" ]; then real "$path"; fi
done)
while IFS=$tab read -r path _; do
    if [ -n "$path" ] && ! printf '%s\n' "$active_real" | grep -Fqx -- "$path"; then
        size=
        case $path in
            /dev/*) type=partition ;;
            *)
                type='file'
                size=$(stat -c %s "$path" 2>/dev/null)
                ;;
        esac
        source_row "$path" "$type" "$size" "" false
    fi
done <<LIST
$boot
LIST

if [ ! -e "$default_file" ] && [ ! -L "$default_file" ]; then
    ok_set default_file 没有
elif [ -z "$managed" ]; then
    ok_set default_file 存在但不是swap
elif [ "$managed" = false ]; then
    ok_set default_file 未纳入管理
else
    ok_set default_file 由脚本管理
    # 正在使用的大小比文件少一页，按文件大小显示。
    if [ -n "$file_size" ]; then
        ok_set file_size "$(((file_size + 1048575) / 1048576))M"
    fi
fi
ok_set others "$others"
