#!/usr/bin/env bash
set -euo pipefail

SCRIPT_NAME="${0##*/}"
SCRIPT_DIR="${0%/*}"
PKGS_DIR="${SCRIPT_DIR}/pkgs"
DAEMON_JSON="/etc/docker/daemon.json"
MARKER_FILE="/etc/docker/daemon.json.managed-by-opsctl"
DOCKER_PKGS="docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin"

ACTION="install"
LOG_MAX_SIZE="50M"
LOG_MAX_FILE="3"
REGISTRY_MIRRORS=""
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
  ${SCRIPT_NAME} install [--log-max-size SIZE] [--log-max-file N] [--registry-mirrors CSV] [--dry-run]
  ${SCRIPT_NAME} configure [--log-max-size SIZE] [--log-max-file N] [--registry-mirrors CSV] [--dry-run]
  ${SCRIPT_NAME} help
EOF
}

detect_pkg_format() {
    [ -r /etc/os-release ] || die "找不到 /etc/os-release"
    # shellcheck disable=SC1091
    . /etc/os-release
    DISTRO="${ID:-}"
    case "${DISTRO}" in
        debian | ubuntu)
            command -v apt-get >/dev/null 2>&1 || die "缺少 apt-get"
            PKG_FORMAT="deb"
            ;;
        rhel | centos | rocky | almalinux | fedora)
            command -v dnf >/dev/null 2>&1 || die "缺少 dnf"
            PKG_FORMAT="rpm"
            ;;
        *)
            die "Docker 官方仓库暂不支持当前发行版: ${DISTRO:-unknown}"
            ;;
    esac
}

normalize_log_size() {
    local raw lower num unit bytes
    raw="$(printf '%s' "$1" | tr -d '[:space:]')"
    lower="$(printf '%s' "${raw}" | tr '[:upper:]' '[:lower:]')"
    case "${lower}" in
        [1-9]*[kmg])
            if printf '%s' "${lower}" | grep -Eq '^[1-9][0-9]{0,5}[kmg]$'; then
                printf '%s' "${lower}"
                return 0
            fi
            ;;
        [1-9]*t)
            num="${lower%t}"
            if printf '%s' "${num}" | grep -Eq '^[1-9][0-9]{0,2}$'; then
                printf '%sg' "$((num * 1024))"
                return 0
            fi
            ;;
    esac
    die "日志单文件上限格式不正确: $1（示例: 50M、100M、1G）"
}

validate_log_file_count() {
    if ! printf '%s' "$1" | grep -Eq '^[1-9][0-9]*$' || [ "$1" -gt 100 ]; then
        die "保留日志份数须为 1~100 之间的整数: $1"
    fi
}

render_daemon_json() {
    local log_size="$1"
    local log_file="$2"
    local mirrors_csv="$3"
    local mirrors_json="" item first=1

    if [ -n "${mirrors_csv}" ]; then
        IFS=',' read -ra items <<< "${mirrors_csv}"
        for raw_item in "${items[@]}"; do
            item="$(printf '%s' "${raw_item}" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"
            [ -n "${item}" ] || continue
            case "${item}" in
                http://* | https://*) ;;
                *) die "镜像加速地址必须以 http:// 或 https:// 开头: ${item}" ;;
            esac
            if printf '%s' "${item}" | grep -Eq '[[:space:]"\\]'; then
                die "镜像加速地址包含非法字符: ${item}"
            fi
            if [ "${first}" -eq 1 ]; then
                mirrors_json="\"${item}\""
                first=0
            else
                mirrors_json="${mirrors_json}, \"${item}\""
            fi
        done
    fi

    if [ -n "${mirrors_json}" ]; then
        cat <<EOF
{
  "live-restore": true,
  "log-driver": "json-file",
  "log-opts": {
    "max-size": "${log_size}",
    "max-file": "${log_file}"
  },
  "registry-mirrors": [${mirrors_json}]
}
EOF
    else
        cat <<EOF
{
  "live-restore": true,
  "log-driver": "json-file",
  "log-opts": {
    "max-size": "${log_size}",
    "max-file": "${log_file}"
  }
}
EOF
    fi
}

check_running_containers_if_conflicting() {
    if command -v docker >/dev/null 2>&1; then
        local running
        running="$(docker ps -q 2>/dev/null | wc -l | tr -d '[:space:]')"
        if [ "${running:-0}" -gt 0 ]; then
            die "检测到当前有 ${running} 个正在运行的容器，请先处理现有 Docker 后再安装"
        fi
    fi
}

POLICY_PATH="/usr/sbin/policy-rc.d"
POLICY_BACKUP=""
POLICY_ACTIVE=0

restore_policy() {
    [ "${POLICY_ACTIVE:-0}" -eq 1 ] || return 0
    POLICY_ACTIVE=0
    rm -f -- "${POLICY_PATH}"
    if [ -n "${POLICY_BACKUP:-}" ] && [ -e "${POLICY_BACKUP}" ]; then
        mv -- "${POLICY_BACKUP}" "${POLICY_PATH}"
    fi
}

install_deb_packages() {
    shopt -s nullglob
    local debs=("${PKGS_DIR}"/*.deb)
    shopt -u nullglob
    [ "${#debs[@]}" -gt 0 ] || die "未找到预下载的 .deb 安装包（${PKGS_DIR}）"

    check_running_containers_if_conflicting

    for p in docker.io docker-doc docker-compose docker-compose-v2 podman-docker containerd runc; do
        if dpkg -s "$p" >/dev/null 2>&1; then
            log "移除冲突的系统包: $p"
            DEBIAN_FRONTEND=noninteractive apt-get remove -y "$p"
        fi
    done

    POLICY_BACKUP="$(mktemp "${POLICY_PATH}.opsctl.XXXXXX")"
    rm -f -- "${POLICY_BACKUP}"
    if [ -e "${POLICY_PATH}" ] || [ -L "${POLICY_PATH}" ]; then
        mv -- "${POLICY_PATH}" "${POLICY_BACKUP}"
    else
        POLICY_BACKUP=""
    fi
    POLICY_ACTIVE=1
    trap restore_policy EXIT
    trap 'exit 130' INT
    trap 'exit 143' TERM HUP

    cat > "${POLICY_PATH}" <<'POLICY'
#!/bin/sh
case "$1" in
  docker|docker.service|docker.socket|containerd|containerd.service) exit 101 ;;
esac
exit 0
POLICY
    chmod 0755 "${POLICY_PATH}"

    apt-mark unhold ${DOCKER_PKGS} >/dev/null 2>&1 || true
    log "刷新 APT 索引以解析基础依赖…"
    DEBIAN_FRONTEND=noninteractive apt-get update -qq
    log "正在安装已校验的 Docker .deb 安装包…"
    DEBIAN_FRONTEND=noninteractive apt-get install -y --allow-downgrades -o Dpkg::Options::=--force-confold "${debs[@]}"
    apt-mark hold ${DOCKER_PKGS} >/dev/null
    restore_policy
    log "已安装并锁定版本: $(dpkg-query -W -f='${Package}=${Version} ' ${DOCKER_PKGS} 2>/dev/null || true)"
}

install_rpm_packages() {
    shopt -s nullglob
    local rpms=("${PKGS_DIR}"/*.rpm)
    shopt -u nullglob
    [ "${#rpms[@]}" -gt 0 ] || die "未找到预下载的 .rpm 安装包（${PKGS_DIR}）"
    [ -f "${PKGS_DIR}/docker-rpm.asc" ] || die "缺少 Docker RPM GPG 公钥文件"

    check_running_containers_if_conflicting

    for p in docker docker-client docker-client-latest docker-common docker-latest docker-latest-logrotate docker-logrotate docker-engine podman-docker moby-engine; do
        if rpm -q "$p" >/dev/null 2>&1; then
            log "移除冲突的系统包: $p"
            dnf remove -y "$p" || true
        fi
    done

    rpm --import "${PKGS_DIR}/docker-rpm.asc"
    for f in "${rpms[@]}"; do
        rpm -K "$f" | grep -q 'signatures OK' || {
            rpm -K "$f" >&2 || true
            die "RPM 安装包 GPG 签名校验失败: $f"
        }
    done
    log "全部 RPM 安装包 Docker GPG 签名校验通过"

    if dnf versionlock list >/dev/null 2>&1; then
        dnf versionlock delete ${DOCKER_PKGS} >/dev/null 2>&1 || true
    fi
    dnf install -y --disableexcludes=main "${rpms[@]}"
    if dnf versionlock list >/dev/null 2>&1; then
        dnf versionlock add ${DOCKER_PKGS} >/dev/null
    fi
    log "已安装版本: $(rpm -q ${DOCKER_PKGS} 2>/dev/null | tr '\n' ' ')"
}

write_daemon_config_and_start() {
    local json_body="$1"
    install -d -m 0755 /etc/docker
    if [ -f "${DAEMON_JSON}" ] && [ ! -f "${MARKER_FILE}" ]; then
        cp -p "${DAEMON_JSON}" "${DAEMON_JSON}.opsctl.bak"
    fi
    printf '%s\n' "${json_body}" > "${DAEMON_JSON}"
    chmod 0644 "${DAEMON_JSON}"
    printf 'managed_at=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "${MARKER_FILE}"
    chmod 0644 "${MARKER_FILE}"

    if command -v dockerd >/dev/null 2>&1 && dockerd --help 2>&1 | grep -q -- '--validate'; then
        dockerd --validate --config-file="${DAEMON_JSON}" >/dev/null || die "daemon.json 配置校验未通过"
    fi

    systemctl daemon-reload
    systemctl enable docker.socket docker.service >/dev/null 2>&1 || systemctl enable docker >/dev/null 2>&1 || true
    systemctl reset-failed docker.service docker.socket >/dev/null 2>&1 || true
    systemctl start containerd.service >/dev/null 2>&1 || true
    systemctl restart docker.socket >/dev/null 2>&1 || true
    systemctl restart docker.service

    local i=0
    while [ "$i" -lt 60 ]; do
        if docker info >/dev/null 2>&1; then
            log "Docker 服务已启动，版本: $(docker version --format '{{.Server.Version}}' 2>/dev/null || echo unknown)"
            return 0
        fi
        i=$((i + 1))
        sleep 1
    done
    die "Docker 服务在 60 秒内未就绪，请检查 journalctl -u docker"
}

if [ "$#" -gt 0 ]; then
    case "$1" in
        install | configure)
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
        --log-max-size)
            require_arg "$@"
            LOG_MAX_SIZE="$2"
            shift 2
            ;;
        --log-max-file)
            require_arg "$@"
            LOG_MAX_FILE="$2"
            shift 2
            ;;
        --registry-mirrors)
            require_arg "$@"
            REGISTRY_MIRRORS="$2"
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
require_command systemctl
NORM_LOG_SIZE="$(normalize_log_size "${LOG_MAX_SIZE}")"
validate_log_file_count "${LOG_MAX_FILE}"
DAEMON_CONTENT="$(render_daemon_json "${NORM_LOG_SIZE}" "${LOG_MAX_FILE}" "${REGISTRY_MIRRORS}")"

case "${ACTION}" in
    install)
        [ -d /run/systemd/system ] || die "当前系统未运行 systemd，无法安装并托管 Docker 服务"
        detect_pkg_format
        if [ "${DRY_RUN}" -eq 1 ]; then
            log "[dry-run] 包格式: ${PKG_FORMAT}（${DISTRO}）"
            log "[dry-run] 安装步骤：控制端验签下载 5 个官方安装包 → 上传校验 → 安装并锁定版本 → 写入 ${DAEMON_JSON} → 启动 docker.service"
            log "--- ${DAEMON_JSON} 预览 ---"
            printf '%s\n' "${DAEMON_CONTENT}"
            exit 0
        fi
        require_root
        if [ "${PKG_FORMAT}" = "deb" ]; then
            install_deb_packages
        else
            install_rpm_packages
        fi
        write_daemon_config_and_start "${DAEMON_CONTENT}"
        ;;
    configure)
        command -v docker >/dev/null 2>&1 || die "Docker 尚未安装"
        if [ "${DRY_RUN}" -eq 1 ]; then
            log "[dry-run] 将更新 ${DAEMON_JSON} 并重启 docker.service"
            log "--- ${DAEMON_JSON} 预览 ---"
            printf '%s\n' "${DAEMON_CONTENT}"
            exit 0
        fi
        require_root
        write_daemon_config_and_start "${DAEMON_CONTENT}"
        ;;
esac
