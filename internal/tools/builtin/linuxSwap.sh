#!/usr/bin/env bash

set -euo pipefail

# 普通用户的 PATH 可能不含 mkswap、swapon 所在的目录，预览时会找不到。
PATH="$PATH:/usr/sbin:/sbin"

SWAP=/var/swap.img
SWAP_SIZE_MB=1000
FSTAB=/etc/fstab
SYSCTL_CONF=/etc/sysctl.d/99-swappiness.conf
PROC_SWAPS=/proc/swaps
PROC_MEMINFO=/proc/meminfo
SWAPPINESS=10
# 写在 fstab 条目的上一行，表示这个 swap 文件由本脚本管理。
MARKER="# Managed by tools/linuxSwap.sh"
# 调整大小时，可用内存除了装下已用的 swap，还要留出的余量。
MEMORY_RESERVE_MB=64
# 创建 swap 文件后磁盘至少保留的空间。
DISK_RESERVE_MB=512

COMMAND=create
SIZE_GIVEN=false
DRY_RUN=false
TMP_FILES=()

log() {
    echo "$*"
}

die() {
    echo "Error: $*" >&2
    exit 1
}

cleanup() {
    local file

    for file in "${TMP_FILES[@]+"${TMP_FILES[@]}"}";do
        rm -f -- "$file"
    done
}

show_help() {
    cat <<EOF
Usage: ${0##*/} [COMMAND] [OPTIONS]

Manage a Linux swap file.

Commands:
  create    Create and enable the swap file (default)
  resize    Replace a managed swap file with one of another size
  remove    Disable and delete a managed swap file with its fstab entry
  adopt     Mark an existing swap file as managed, without changing the swap

Options:
  -f, --file PATH    Use a custom swap file path
  -s, --size SIZE    Use a custom swap size, such as 2048, 2048M, or 2G
  -n, --dry-run      Show what would be done without changing anything; root is not needed
  -h, --help         Show this help message and exit

Defaults:
  Swap file:    $SWAP
  Swap size:    ${SWAP_SIZE_MB}MiB
  fstab file:   $FSTAB
  sysctl file:  $SYSCTL_CONF
  swappiness:   $SWAPPINESS

Examples:
  sudo ${0##*/} --size 2G
  sudo ${0##*/} --file /var/swapfile --size 2048M
  sudo ${0##*/} resize --size 4G
  ${0##*/} remove --dry-run

Notes:
  This script must be run as root unless --help or --dry-run is used.
  A swap file is managed when the line above its fstab entry is the marker comment
  that create and adopt write. resize and remove refuse any other swap file.
  resize disables the swap for a short time, and requires enough available memory
  for what it holds.
  Containers and swap files on btrfs or zfs are not supported.
  It creates the swap file if missing, enables it, and appends an fstab entry if needed.
  It writes vm.swappiness to the sysctl config file and applies it immediately.
  create only uses the size option when the swap file does not already exist.
EOF
}

normalize_size() {
    local number
    local unit
    local value

    value=$1

    if [[ ! "$value" =~ ^([1-9][0-9]*)([mMgG]?)$ ]];then
        die "Swap size must be a positive integer with optional M or G suffix: $value"
    fi

    number=${BASH_REMATCH[1]}
    unit=${BASH_REMATCH[2]}
    SIZE_GIVEN=true

    # 避免超长数字在换算时溢出。
    if ((${#number} > 9));then
        die "Swap size is too large: $value"
    fi

    case "$unit" in
        g|G)
            SWAP_SIZE_MB=$((number * 1024))
            ;;
        ""|m|M)
            SWAP_SIZE_MB=$number
            ;;
    esac
}

validate_swap_path_value() {
    if [[ -z "$SWAP" || "$SWAP" != /* || "$SWAP" == "/" ]];then
        die "Invalid swap file path: $SWAP"
    fi

    # fstab 和 /proc/swaps 以空白分隔字段，特殊字符需要转义才能正确识别。
    if [[ ! "$SWAP" =~ ^[A-Za-z0-9._/-]+$ || "/$SWAP/" == *"/../"* || "$SWAP" == *//* || "$SWAP" == */ ]];then
        die "Swap file path must only contain letters, digits, '.', '_', '-' and '/': $SWAP"
    fi
}

parse_args() {
    case "${1:-}" in
        create|resize|remove|adopt)
            COMMAND=$1
            shift
            ;;
    esac

    while (($# > 0));do
        case "$1" in
            -h|--help)
                show_help
                exit 0
                ;;
            -f|--file)
                if (($# < 2));then
                    die "Missing value for $1"
                fi
                SWAP=$2
                shift 2
                ;;
            --file=*)
                SWAP=${1#*=}
                shift
                ;;
            -s|--size)
                if (($# < 2));then
                    die "Missing value for $1"
                fi
                normalize_size "$2"
                shift 2
                ;;
            --size=*)
                normalize_size "${1#*=}"
                shift
                ;;
            -n|--dry-run)
                DRY_RUN=true
                shift
                ;;
            *)
                die "Unknown option: $1"
                ;;
        esac
    done

    if [[ "$COMMAND" == resize && "$SIZE_GIVEN" == false ]];then
        die "resize needs --size"
    fi

    if [[ "$COMMAND" == remove || "$COMMAND" == adopt ]] && [[ "$SIZE_GIVEN" == true ]];then
        die "$COMMAND does not take --size"
    fi

    validate_swap_path_value
}

require_root() {
    if [[ "$DRY_RUN" == true ]];then
        return
    fi

    if ((EUID != 0));then
        die "Need run as root."
    fi
}

require_linux() {
    if [[ "$(uname)" != "Linux" ]];then
        die "Only run on Linux"
    fi
}

# swap 属于宿主机内核，在容器里创建或关闭会失败，或者影响整台宿主机。
require_host() {
    local container=false

    if command -v systemd-detect-virt >/dev/null 2>&1 && systemd-detect-virt --container --quiet;then
        container=true
    elif [[ -e /.dockerenv || -e /run/.containerenv || -e /run/systemd/container ]];then
        container=true
    fi

    if [[ "$container" == true ]];then
        die "Swap cannot be managed inside a container. Do it on the host."
    fi
}

# btrfs 的 swap 文件需要关闭写时复制，zfs 不支持 swap 文件。
require_filesystem() {
    local type

    type=$(df --output=fstype "${SWAP%/*}/" | awk 'NR == 2')
    case "$type" in
        btrfs|zfs)
            die "Swap files on $type are not supported: $SWAP"
            ;;
    esac
}

require_commands() {
    local cmd

    for cmd in awk chmod cp date dd df mkswap mktemp mv swapoff swapon sysctl;do
        if ! command -v "$cmd" >/dev/null 2>&1;then
            die "Missing required command: $cmd"
        fi
    done
}

validate_paths() {
    local swap_dir
    local sysctl_dir

    # 写入系统文件前先校验路径，避免空路径、目录或符号链接导致误操作。
    validate_swap_path_value

    if [[ -L "$SWAP" ]];then
        die "Swap file must not be a symbolic link: $SWAP"
    fi

    if [[ -e "$SWAP" && ! -f "$SWAP" ]];then
        die "Swap path exists but is not a regular file: $SWAP"
    fi

    swap_dir=${SWAP%/*}/
    if [[ ! -d "$swap_dir" ]];then
        die "Swap directory does not exist: $swap_dir"
    fi

    if [[ ! -f "$FSTAB" ]];then
        die "Cannot find fstab: $FSTAB"
    fi

    # 改写时以新文件替换，会把链接变成普通文件，而真正的文件没有更新。
    if [[ -L "$FSTAB" ]];then
        die "fstab must not be a symbolic link: $FSTAB"
    fi

    # 预览不写入文件，不要求有写权限。
    if [[ "$DRY_RUN" == false && ! -w "$FSTAB" ]];then
        die "Cannot write fstab: $FSTAB"
    fi

    # 只有创建时才写入 sysctl 配置。
    if [[ "$COMMAND" != create ]];then
        return
    fi

    sysctl_dir=${SYSCTL_CONF%/*}
    if [[ ! -d "$sysctl_dir" ]];then
        die "Sysctl directory does not exist: $sysctl_dir"
    fi

    if [[ -L "$SYSCTL_CONF" ]];then
        die "Sysctl config must not be a symbolic link: $SYSCTL_CONF"
    fi

    if [[ -e "$SYSCTL_CONF" && ! -f "$SYSCTL_CONF" ]];then
        die "Sysctl config exists but is not a regular file: $SYSCTL_CONF"
    fi

    if [[ "$DRY_RUN" == true ]];then
        return
    fi

    if [[ ! -w "$sysctl_dir" ]];then
        die "Cannot write sysctl directory: $sysctl_dir"
    fi

    if [[ -e "$SYSCTL_CONF" && ! -w "$SYSCTL_CONF" ]];then
        die "Cannot write sysctl config: $SYSCTL_CONF"
    fi
}

has_fstab_entry() {
    awk -v path="$SWAP" '$1 == path && $3 == "swap" { found=1 } END { exit found ? 0 : 1 }' "$FSTAB"
}

is_managed() {
    awk -v path="$SWAP" -v marker="$MARKER" '
        $1 == path && $3 == "swap" && previous == marker { found=1 }
        { previous=$0 }
        END { exit found ? 0 : 1 }' "$FSTAB"
}

require_managed() {
    if ! is_managed;then
        die "$SWAP is not managed by this script. Run '${0##*/} adopt --file $SWAP' first if it should be."
    fi
}

# 检查目录所在磁盘能否容纳新文件，$1 是能够先释放出来的空间。
require_disk_space() {
    local free
    local reclaimed=$1

    free=$(df --output=avail -B1M "${SWAP%/*}/" | awk 'NR == 2 { print $1 }')
    if ((free + reclaimed < SWAP_SIZE_MB + DISK_RESERVE_MB));then
        die "Not enough disk space for a ${SWAP_SIZE_MB}MiB swap file: ${free}MiB free, ${reclaimed}MiB reclaimable, ${DISK_RESERVE_MB}MiB must stay free."
    fi
}

# 用 awk 程序改写 fstab：先备份，再写临时文件后改名，避免中断时留下不完整的文件。
rewrite_fstab() {
    local tmp

    tmp=$(mktemp "${FSTAB}.XXXXXX")
    TMP_FILES+=("$tmp")
    awk -v path="$SWAP" -v marker="$MARKER" "$1" "$FSTAB" > "$tmp"

    # 移除唯一的条目后，文件可以是空的。
    if [[ "$COMMAND" != remove && ! -s "$tmp" ]];then
        die "Refusing to write an empty fstab."
    fi

    cp -p "$FSTAB" "${FSTAB}.bak.$(date +%Y%m%d%H%M%S)"
    chmod --reference="$FSTAB" "$tmp"
    chown --reference="$FSTAB" "$tmp"
    mv -f "$tmp" "$FSTAB"

    # systemd 按 fstab 生成启动项，改动后要重新读取。
    if [[ -d /run/systemd/system ]];then
        systemctl daemon-reload || true
    fi
}

# 先写入同目录的临时文件再改名，中断后不会留下不完整的 swap 文件。
create_swap_file() {
    local tmp

    log "Create $SWAP file, wait a minute..."

    # 调用处检查返回值，函数里的 set -e 不生效，所以每一步都要自己检查。
    tmp=$(mktemp "${SWAP}.XXXXXX") || return 1
    TMP_FILES+=("$tmp")
    chmod 0600 "$tmp" || return 1
    dd if=/dev/zero of="$tmp" bs=1M count="$SWAP_SIZE_MB" || return 1
    mkswap "$tmp" || return 1
    mv -f "$tmp" "$SWAP"
}

# 内核记录的是真实路径。上级目录是符号链接时，和参数里的路径不同。
active_path() {
    readlink -f -- "$SWAP" || echo "$SWAP"
}

is_swap_enabled() {
    awk -v path="$(active_path)" 'NR > 1 && $1 == path { found=1 } END { exit found ? 0 : 1 }' "$PROC_SWAPS"
}

enable_swap() {
    if is_swap_enabled;then
        log "Swap is already enabled."
        return
    fi

    if ! swapon "$SWAP";then
        die "Failed to enable swap: $SWAP"
    fi

    log "Swap enabled: $SWAP"
}

ensure_fstab_entry() {
    if has_fstab_entry;then
        log "fstab entry already exists."
        return
    fi

    # 修改 fstab 前保留备份，便于手工回滚启动项。末尾缺少换行时先补上，避免和最后一行连在一起。
    # shellcheck disable=SC2016
    rewrite_fstab '{ print } END { print marker; print path " none swap sw 0 0" }'
    log "Added swap entry to $FSTAB."
}

ensure_swappiness_sysctl() {
    if [[ -f "$SYSCTL_CONF" ]] && awk -v value="$SWAPPINESS" '$0 == "vm.swappiness = " value { found=1 } END { exit found ? 0 : 1 }' "$SYSCTL_CONF";then
        log "Sysctl swappiness config already exists."
    else
        # 覆盖 sysctl 专用配置前保留备份，便于手工回滚内核参数。
        if [[ -f "$SYSCTL_CONF" ]];then
            cp "$SYSCTL_CONF" "${SYSCTL_CONF}.bak.$(date +%Y%m%d%H%M%S)"
        fi

        printf 'vm.swappiness = %s\n' "$SWAPPINESS" > "$SYSCTL_CONF"
        chmod 0644 "$SYSCTL_CONF"
        log "Configured vm.swappiness=$SWAPPINESS in $SYSCTL_CONF."
    fi

    sysctl -p "$SYSCTL_CONF" >/dev/null
}

# 已用的 swap，以 MiB 计，向上取整。
swap_used_mb() {
    awk -v path="$(active_path)" 'NR > 1 && $1 == path { used=$4 } END { print int((used + 1023) / 1024) }' "$PROC_SWAPS"
}

memory_available_mb() {
    awk '/^MemAvailable:/ { print int($2 / 1024) }' "$PROC_MEMINFO"
}

# 关闭 swap 时，其中的内容会全部回到内存。
require_memory() {
    local available
    local used

    used=$(swap_used_mb)
    available=$(memory_available_mb)
    if ((used > 0 && available < used + MEMORY_RESERVE_MB));then
        die "Not enough memory to disable the swap: ${used}MiB in use, ${available}MiB of memory available, ${MEMORY_RESERVE_MB}MiB must stay free."
    fi
}

# 文件大小，以 MiB 计，向上取整。
file_size_mb() {
    echo $((($(stat -c %s "$SWAP") + 1048575) / 1048576))
}

do_create() {
    local created=false

    if [[ ! -e "$SWAP" ]];then
        require_disk_space 0
    fi

    if [[ "$DRY_RUN" == true ]];then
        if [[ -e "$SWAP" ]];then
            log "Swap file already exists and keeps its size: $SWAP"
        else
            log "+ create a ${SWAP_SIZE_MB}MiB swap file at $SWAP"
        fi
        is_swap_enabled || log "+ swapon $SWAP"
        has_fstab_entry || log "+ add the marker and the entry of $SWAP to $FSTAB"
        log "+ set vm.swappiness = $SWAPPINESS in $SYSCTL_CONF"
        return
    fi

    if [[ ! -e "$SWAP" ]];then
        create_swap_file || die "Failed to create the swap file: $SWAP"
        created=true
    else
        log "Already exist swap file."
        chmod 0600 "$SWAP"
    fi

    enable_swap
    # 文件是刚创建的，fstab 里遗留的同名条目也归本脚本管理。
    if [[ "$created" == true ]] && has_fstab_entry && ! is_managed;then
        mark_managed
    fi
    ensure_fstab_entry
    ensure_swappiness_sysctl
}

do_resize() {
    local old_size

    require_managed
    if [[ ! -f "$SWAP" ]];then
        die "Swap file does not exist: $SWAP"
    fi

    old_size=$(file_size_mb)
    if ((old_size == SWAP_SIZE_MB));then
        log "Swap file already has ${SWAP_SIZE_MB}MiB."
        if [[ "$DRY_RUN" == false ]];then
            enable_swap
        fi
        return
    fi

    require_memory
    require_disk_space "$old_size"

    if [[ "$DRY_RUN" == true ]];then
        log "+ swapoff $SWAP ($(swap_used_mb)MiB in use, $(memory_available_mb)MiB of memory available)"
        log "+ replace the ${old_size}MiB swap file with one of ${SWAP_SIZE_MB}MiB"
        log "+ swapon $SWAP"
        return
    fi

    if is_swap_enabled && ! swapoff "$SWAP";then
        die "Failed to disable the swap. It is unchanged: $SWAP"
    fi

    # 旧文件占用的空间可能是新文件需要的，所以先删除再创建；失败时按原大小重建。
    rm -f -- "$SWAP"
    if create_swap_file && swapon "$SWAP";then
        log "Swap resized from ${old_size}MiB to ${SWAP_SIZE_MB}MiB: $SWAP"
        return
    fi

    log "Resize failed, restoring the ${old_size}MiB swap file."
    cleanup
    rm -f -- "$SWAP"
    SWAP_SIZE_MB=$old_size
    if create_swap_file && swapon "$SWAP";then
        die "Failed to resize the swap. The swap file was restored with its former size."
    fi
    die "Failed to resize the swap, and to restore it. There is no swap at $SWAP now."
}

do_remove() {
    require_managed
    require_memory

    if [[ "$DRY_RUN" == true ]];then
        if is_swap_enabled;then
            log "+ swapoff $SWAP ($(swap_used_mb)MiB in use, $(memory_available_mb)MiB of memory available)"
        fi
        log "+ remove the marker and the entry of $SWAP from $FSTAB"
        log "+ rm -f $SWAP"
        return
    fi

    if is_swap_enabled && ! swapoff "$SWAP";then
        die "Failed to disable the swap. It is unchanged: $SWAP"
    fi

    # shellcheck disable=SC2016
    rewrite_fstab '
        { line[NR]=$0; entry[NR]=($1 == path && $3 == "swap") }
        END {
            for (i = 1; i <= NR; i++) {
                if (entry[i] || (line[i] == marker && entry[i + 1])) continue
                print line[i]
            }
        }'
    rm -f -- "$SWAP"
    log "Removed the swap file and its fstab entry: $SWAP"
}

# 在已有的 fstab 条目上方写入标记。
mark_managed() {
    # shellcheck disable=SC2016
    rewrite_fstab '
        $1 == path && $3 == "swap" && !done { print marker; done=1 }
        { print }'
    log "Marked $SWAP as managed in $FSTAB."
}

do_adopt() {
    if [[ ! -f "$SWAP" ]];then
        die "Swap file does not exist: $SWAP"
    fi

    if is_managed;then
        log "Swap file is already managed: $SWAP"
        return
    fi

    if ! is_swap_enabled && ! has_fstab_entry;then
        die "$SWAP is neither enabled nor listed in $FSTAB as swap."
    fi

    if [[ "$DRY_RUN" == true ]];then
        if has_fstab_entry;then
            log "+ write the marker above the entry of $SWAP in $FSTAB"
        else
            log "+ add the marker and the entry of $SWAP to $FSTAB"
        fi
        return
    fi

    if ! has_fstab_entry;then
        ensure_fstab_entry
        return
    fi

    mark_managed
}

main() {
    parse_args "$@"

    require_linux
    require_root
    require_host
    require_commands
    validate_paths
    require_filesystem

    trap cleanup EXIT
    trap 'exit 130' INT
    trap 'exit 143' TERM

    "do_$COMMAND"
}

main "$@"
