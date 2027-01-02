#!/usr/bin/env bash
set -euo pipefail

SCRIPT_NAME="${0##*/}"
MARKER="# Managed by tools/apt-source.sh"
BACKUP_META="/etc/apt/.opsctl-apt-source.meta"
BACKUP_FILE="/etc/apt/.opsctl-apt-source.bak"

ACTION="apply"
MIRROR=""
CUSTOM_URL=""
DRY_RUN=0

log() {
    printf '%s\n' "$*"
}

die() {
    printf 'ERROR: %s\n' "$*" >&2
    exit 1
}

require_arg() {
    if [ "$#" -lt 2 ] || [ -z "${2:-}" ]; then
        die "Option $1 requires a value"
    fi
}

require_linux() {
    [ "$(uname -s)" = "Linux" ] || die "This action only runs on Linux."
}

require_root() {
    [ "${EUID}" -eq 0 ] || die "Root privilege is required (use sudo or --dry-run)."
}

require_command() {
    local cmd
    for cmd in "$@"; do
        command -v "${cmd}" >/dev/null 2>&1 || die "Required command not found: ${cmd}"
    done
}

usage() {
    cat <<EOF
Usage:
  ${SCRIPT_NAME} apply --mirror PRESET [--custom-url URL] [--dry-run]
  ${SCRIPT_NAME} reset [--dry-run]
  ${SCRIPT_NAME} help
EOF
}

detect_os() {
    [ -r /etc/os-release ] || die "找不到 /etc/os-release"
    # shellcheck disable=SC1091
    . /etc/os-release
    DISTRO="${ID:-}"
    CODENAME="${VERSION_CODENAME:-}"
    case "${DISTRO}" in
        debian | ubuntu) ;;
        *) die "仅支持 Debian 或 Ubuntu（当前: ${DISTRO:-unknown}）" ;;
    esac
    [ -n "${CODENAME}" ] || die "无法读取系统发行版代号（VERSION_CODENAME）"

    ARCH="amd64"
    case "$(uname -m)" in
        aarch64 | arm64) ARCH="arm64" ;;
    esac

    if [ "${DISTRO}" = "debian" ] && [ -f /etc/apt/sources.list.d/debian.sources ]; then
        FORMAT="deb822"
        TARGET_FILE="/etc/apt/sources.list.d/debian.sources"
    elif [ "${DISTRO}" = "ubuntu" ] && [ -f /etc/apt/sources.list.d/ubuntu.sources ]; then
        FORMAT="deb822"
        TARGET_FILE="/etc/apt/sources.list.d/ubuntu.sources"
    else
        FORMAT="list"
        TARGET_FILE="/etc/apt/sources.list"
    fi
}

resolve_uris() {
    local preset="$1"
    local custom="$2"
    local ubuntu_path="ubuntu"
    if [ "${ARCH}" = "arm64" ]; then
        ubuntu_path="ubuntu-ports"
    fi

    if [ "${DISTRO}" = "debian" ]; then
        case "${preset}" in
            official)
                MAIN_URI="http://deb.debian.org/debian"
                SEC_URI="http://security.debian.org/debian-security"
                ;;
            tuna)
                MAIN_URI="https://mirrors.tuna.tsinghua.edu.cn/debian"
                SEC_URI="https://mirrors.tuna.tsinghua.edu.cn/debian-security"
                ;;
            aliyun)
                MAIN_URI="https://mirrors.aliyun.com/debian"
                SEC_URI="https://mirrors.aliyun.com/debian-security"
                ;;
            ustc)
                MAIN_URI="https://mirrors.ustc.edu.cn/debian"
                SEC_URI="https://mirrors.ustc.edu.cn/debian-security"
                ;;
            tencent)
                MAIN_URI="https://mirrors.cloud.tencent.com/debian"
                SEC_URI="https://mirrors.cloud.tencent.com/debian-security"
                ;;
            custom)
                validate_custom_url "${custom}"
                MAIN_URI="${custom%/}"
                case "${MAIN_URI}" in
                    */debian) SEC_URI="${MAIN_URI}-security" ;;
                    *) SEC_URI="${MAIN_URI}" ;;
                esac
                ;;
            *)
                die "不支持的镜像源预设: ${preset}"
                ;;
        esac
    else
        case "${preset}" in
            official)
                if [ "${ARCH}" = "arm64" ]; then
                    MAIN_URI="http://ports.ubuntu.com/ubuntu-ports"
                    SEC_URI="http://ports.ubuntu.com/ubuntu-ports"
                else
                    MAIN_URI="http://archive.ubuntu.com/ubuntu"
                    SEC_URI="http://security.ubuntu.com/ubuntu"
                fi
                ;;
            tuna)
                MAIN_URI="https://mirrors.tuna.tsinghua.edu.cn/${ubuntu_path}"
                SEC_URI="${MAIN_URI}"
                ;;
            aliyun)
                MAIN_URI="https://mirrors.aliyun.com/${ubuntu_path}"
                SEC_URI="${MAIN_URI}"
                ;;
            ustc)
                MAIN_URI="https://mirrors.ustc.edu.cn/${ubuntu_path}"
                SEC_URI="${MAIN_URI}"
                ;;
            tencent)
                MAIN_URI="https://mirrors.cloud.tencent.com/${ubuntu_path}"
                SEC_URI="${MAIN_URI}"
                ;;
            custom)
                validate_custom_url "${custom}"
                MAIN_URI="${custom%/}"
                SEC_URI="${MAIN_URI}"
                ;;
            *)
                die "不支持的镜像源预设: ${preset}"
                ;;
        esac
    fi
}

validate_custom_url() {
    local u="$1"
    [ -n "$u" ] || die "选择「自定义地址」时必须填写自定义镜像地址"
    case "$u" in
        http://* | https://*) ;;
        *) die "自定义镜像地址必须以 http:// 或 https:// 开头" ;;
    esac
    if printf '%s' "$u" | grep -Eq "[[:space:]'\"\\\\]"; then
        die "自定义镜像地址包含非法字符"
    fi
}

debian_components() {
    case "${CODENAME}" in
        buster | bullseye) printf 'main contrib non-free' ;;
        *) printf 'main contrib non-free non-free-firmware' ;;
    esac
}

debian_security_suite() {
    case "${CODENAME}" in
        buster) printf '%s/updates' "${CODENAME}" ;;
        *) printf '%s-security' "${CODENAME}" ;;
    esac
}

render_sources() {
    local comps sec_suite
    if [ "${DISTRO}" = "debian" ]; then
        comps="$(debian_components)"
        sec_suite="$(debian_security_suite)"
        if [ "${FORMAT}" = "deb822" ]; then
            cat <<EOF
${MARKER}
Types: deb
URIs: ${MAIN_URI}
Suites: ${CODENAME} ${CODENAME}-updates ${CODENAME}-backports
Components: ${comps}
Signed-By: /usr/share/keyrings/debian-archive-keyring.gpg

Types: deb
URIs: ${SEC_URI}
Suites: ${sec_suite}
Components: ${comps}
Signed-By: /usr/share/keyrings/debian-archive-keyring.gpg
EOF
        else
            cat <<EOF
${MARKER}
deb ${MAIN_URI} ${CODENAME} ${comps}
deb ${MAIN_URI} ${CODENAME}-updates ${comps}
deb ${MAIN_URI} ${CODENAME}-backports ${comps}
deb ${SEC_URI} ${sec_suite} ${comps}
EOF
        fi
    else
        comps="main restricted universe multiverse"
        if [ "${FORMAT}" = "deb822" ]; then
            cat <<EOF
${MARKER}
Types: deb
URIs: ${MAIN_URI}
Suites: ${CODENAME} ${CODENAME}-updates ${CODENAME}-backports
Components: ${comps}
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg

Types: deb
URIs: ${SEC_URI}
Suites: ${CODENAME}-security
Components: ${comps}
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg
EOF
        else
            cat <<EOF
${MARKER}
deb ${MAIN_URI} ${CODENAME} ${comps}
deb ${MAIN_URI} ${CODENAME}-updates ${comps}
deb ${MAIN_URI} ${CODENAME}-backports ${comps}
deb ${SEC_URI} ${CODENAME}-security ${comps}
EOF
        fi
    fi
}

if [ "$#" -gt 0 ]; then
    case "$1" in
        apply | reset)
            ACTION="$1"
            shift
            ;;
        help | -h | --help)
            usage
            exit 0
            ;;
        --*) ;;
        *)
            die "Unknown command: $1"
            ;;
    esac
fi

while [ "$#" -gt 0 ]; do
    case "$1" in
        --mirror)
            require_arg "$@"
            MIRROR="$2"
            shift 2
            ;;
        --custom-url)
            require_arg "$@"
            CUSTOM_URL="$2"
            shift 2
            ;;
        --dry-run)
            DRY_RUN=1
            shift
            ;;
        -h | --help)
            usage
            exit 0
            ;;
        *)
            die "Unknown option: $1"
            ;;
    esac
done

require_linux
require_command apt-get grep sed uname
detect_os

case "${ACTION}" in
    apply)
        [ -n "${MIRROR}" ] || die "缺少 --mirror 参数"
        resolve_uris "${MIRROR}" "${CUSTOM_URL}"

        if [ "${DRY_RUN}" -eq 1 ]; then
            log "[dry-run] 目标文件 (${FORMAT}): ${TARGET_FILE}"
            log "[dry-run] 主源: ${MAIN_URI}"
            log "[dry-run] 安全源: ${SEC_URI}"
            log "--- 生成内容预览 ---"
            render_sources
            exit 0
        fi

        require_root
        prev_backup="$(mktemp)"
        had_prev=0
        if [ -f "${TARGET_FILE}" ]; then
            cp -p "${TARGET_FILE}" "${prev_backup}"
            had_prev=1
        fi
        rollback() {
            if [ "${had_prev}" -eq 1 ]; then
                mv -f "${prev_backup}" "${TARGET_FILE}" || true
            else
                rm -f "${TARGET_FILE}" "${prev_backup}" || true
            fi
        }
        trap 'rm -f -- "${prev_backup}"' EXIT

        if [ ! -f "${BACKUP_FILE}" ] && [ "${had_prev}" -eq 1 ]; then
            cp -p "${TARGET_FILE}" "${BACKUP_FILE}"
            printf '%s\n' "${TARGET_FILE}" > "${BACKUP_META}"
        fi

        install -d -m 0755 "$(dirname "${TARGET_FILE}")"
        render_sources > "${TARGET_FILE}"
        chmod 0644 "${TARGET_FILE}"

        log "正在执行 apt-get update 验证新软件源…"
        if ! DEBIAN_FRONTEND=noninteractive apt-get update; then
            rollback
            die "apt-get update 失败，已自动恢复原软件源配置"
        fi
        log "已切换 APT 源为 ${MAIN_URI} 并通过 apt-get update 校验"
        ;;
    reset)
        [ -f "${BACKUP_FILE}" ] && [ -f "${BACKUP_META}" ] || die "未找到切换前的软件源备份，无法恢复"
        orig_target="$(cat "${BACKUP_META}")"
        [ -n "${orig_target}" ] || die "软件源备份元数据无效"

        if [ "${DRY_RUN}" -eq 1 ]; then
            log "[dry-run] 将从 ${BACKUP_FILE} 恢复 ${orig_target} 并执行 apt-get update"
            exit 0
        fi

        require_root
        cp -p "${BACKUP_FILE}" "${orig_target}"
        log "正在执行 apt-get update 验证恢复后的软件源…"
        DEBIAN_FRONTEND=noninteractive apt-get update || die "恢复后执行 apt-get update 失败"
        rm -f -- "${BACKUP_FILE}" "${BACKUP_META}"
        log "已恢复原软件源配置（${orig_target}）"
        ;;
esac
