#!/usr/bin/env bash
set -euo pipefail

SCRIPT_NAME="${0##*/}"
SUDOERS_DIR="/etc/sudoers.d"
MARKER="# Managed by tools/enableSudo.sh"

ACTION="grant"
TARGET_USER=""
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
  ${SCRIPT_NAME} grant --user USERNAME [--dry-run]
  ${SCRIPT_NAME} revoke --user USERNAME [--dry-run]
  ${SCRIPT_NAME} help

Manage passwordless sudo drop-in rules in ${SUDOERS_DIR}.
EOF
}

validate_username() {
    local u="$1"
    [ -n "$u" ] || die "必须指定用户名（--user）"
    [ "$u" != "root" ] || die "root 用户本身无需配置免密 sudo"
    if ! printf '%s' "$u" | grep -Eq '^[a-z_][a-z0-9_-]{0,31}$'; then
        die "用户名格式不合法: ${u}"
    fi
    id "$u" >/dev/null 2>&1 || die "目标用户不存在: ${u}"
}

target_file_for() {
    printf '%s/opsctl-%s' "${SUDOERS_DIR}" "$1"
}

check_sudoers_includedir() {
    if [ -r /etc/sudoers ]; then
        if ! grep -Eq '^[#@]includedir[[:space:]]+/etc/sudoers\.d([[:space:]]|$)' /etc/sudoers; then
            die "/etc/sudoers 未启用 /etc/sudoers.d 目录，请先检查配置"
        fi
    fi
}

if [ "$#" -gt 0 ]; then
    case "$1" in
        grant | revoke)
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
        --user)
            require_arg "$@"
            TARGET_USER="$2"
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
require_command sudo visudo id grep
validate_username "${TARGET_USER}"
TARGET_FILE="$(target_file_for "${TARGET_USER}")"

case "${ACTION}" in
    grant)
        if [ -e "${TARGET_FILE}" ] && ! grep -Fqs "${MARKER}" "${TARGET_FILE}" 2>/dev/null; then
            die "${TARGET_FILE} 已存在且不由本工具管理，请先手动检查"
        fi

        tmp_file="$(mktemp)"
        trap 'rm -f -- "${tmp_file}"' EXIT
        cat > "${tmp_file}" <<EOF
${MARKER}
${TARGET_USER} ALL=(ALL:ALL) NOPASSWD: ALL
EOF
        chmod 0440 "${tmp_file}"
        visudo -cf "${tmp_file}" >/dev/null || die "visudo 语法校验未通过"

        if [ "${DRY_RUN}" -eq 1 ]; then
            check_sudoers_includedir
            log "[dry-run] 将写入 ${TARGET_FILE} (0440)："
            cat "${tmp_file}"
            log "[dry-run] visudo -cf 校验通过"
            exit 0
        fi

        require_root
        check_sudoers_includedir
        install -d -m 0750 "${SUDOERS_DIR}"
        mv -f "${tmp_file}" "${TARGET_FILE}"
        chmod 0440 "${TARGET_FILE}"
        chown root:root "${TARGET_FILE}" 2>/dev/null || true
        visudo -cf "${TARGET_FILE}"
        log "已为 ${TARGET_USER} 开启免密 sudo（${TARGET_FILE}）"
        ;;
    revoke)
        if [ ! -e "${TARGET_FILE}" ]; then
            log "${TARGET_FILE} 不存在，无需撤销"
            exit 0
        fi
        if ! grep -Fqs "${MARKER}" "${TARGET_FILE}" 2>/dev/null; then
            die "${TARGET_FILE} 不是由本工具创建，拒绝删除"
        fi
        if [ "${DRY_RUN}" -eq 1 ]; then
            log "[dry-run] 将删除 ${TARGET_FILE}"
            exit 0
        fi
        require_root
        rm -f -- "${TARGET_FILE}"
        log "已撤销 ${TARGET_USER} 的免密 sudo（已删除 ${TARGET_FILE}）"
        ;;
esac
