#!/usr/bin/env bash
set -euo pipefail

# Default repository, installation target, and binary name.
readonly DEFAULT_REPO="sunliang711/ops-studio"
readonly DEFAULT_INSTALL_DIR="/usr/local/bin"
readonly BINARY_NAME="opsctl"

REPO="${OPSCTL_REPO:-${DEFAULT_REPO}}"
VERSION="${OPSCTL_VERSION:-latest}"
INSTALL_DIR="${OPSCTL_INSTALL_DIR:-${DEFAULT_INSTALL_DIR}}"
DRY_RUN=0
TMP_DIR=""

# Print an informational log message to stdout.
log() {
  printf '[opsctl-install] %s\n' "$*"
}

# Print a warning message to stderr.
warn() {
  printf '[opsctl-install] 警告: %s\n' "$*" >&2
}

# Print an error message to stderr and exit with non-zero status.
die() {
  printf '[opsctl-install] 错误: %s\n' "$*" >&2
  exit 1
}

# Clean up temporary working directory on script exit.
cleanup() {
  if [ -n "${TMP_DIR}" ] && [ -d "${TMP_DIR}" ] && [ "${TMP_DIR}" != "/" ]; then
    rm -rf -- "${TMP_DIR}"
  fi
}

# Display CLI usage, options, and environment variable overrides.
usage() {
  cat <<'EOF'
opsctl GitHub Release 下载安装脚本

用法:
  install.sh [选项] [版本号]

选项:
  -v, --version <tag>       指定安装版本（例如 v0.2.0 或 0.2.0），默认 latest
  -d, --install-dir <dir>   指定安装目录（默认 /usr/local/bin）
      --repo <owner/repo>   指定 GitHub 仓库（默认 sunliang711/ops-studio）
      --dry-run             仅执行前置检查并解析下载地址，不写入目标目录
  -h, --help                显示帮助信息

环境变量:
  OPSCTL_VERSION            默认安装版本（同 --version）
  OPSCTL_INSTALL_DIR        默认安装目录（同 --install-dir）
  OPSCTL_REPO               默认 GitHub 仓库（同 --repo）

示例:
  sudo ./scripts/install.sh
  sudo ./scripts/install.sh --version v0.2.0
  ./scripts/install.sh --install-dir "$HOME/.local/bin" v0.2.0
EOF
}

# Normalize user-supplied version strings into "latest" or "v<major>.<minor>.<patch>".
normalize_version() {
  local raw="$1"
  if [ -z "${raw}" ]; then
    die "版本号不能为空"
  fi
  if [ "${raw}" = "latest" ]; then
    printf '%s\n' "latest"
    return
  fi
  if [[ "${raw}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    raw="v${raw}"
  fi
  if [[ ! "${raw}" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    die "不支持的版本号格式: ${raw}（请使用 latest 或 va.b.c，如 v0.2.0）"
  fi
  printf '%s\n' "${raw}"
}

# Parse command-line options and optional positional version argument.
parse_args() {
  local positional_set=0

  while [ "$#" -gt 0 ]; do
    case "$1" in
      -v|--version)
        [ "$#" -ge 2 ] || die "$1 需要参数"
        VERSION="$2"
        shift 2
        ;;
      -d|--install-dir)
        [ "$#" -ge 2 ] || die "$1 需要参数"
        INSTALL_DIR="$2"
        shift 2
        ;;
      --repo)
        [ "$#" -ge 2 ] || die "--repo 需要参数"
        REPO="$2"
        shift 2
        ;;
      --dry-run)
        DRY_RUN=1
        shift
        ;;
      -h|--help)
        usage
        exit 0
        ;;
      --)
        shift
        break
        ;;
      -*)
        die "未知参数: $1（使用 --help 查看帮助）"
        ;;
      *)
        if [ "${positional_set}" -eq 1 ]; then
          die "多余的位置参数: $1（只能指定一个版本号）"
        fi
        VERSION="$1"
        positional_set=1
        shift
        ;;
    esac
  done

  if [ "$#" -gt 0 ]; then
    if [ "${positional_set}" -eq 1 ] || [ "$#" -gt 1 ]; then
      die "多余的位置参数: $*（只能指定一个版本号）"
    fi
    VERSION="$1"
  fi

  VERSION="$(normalize_version "${VERSION}")"

  # Reject unexpected characters in repository slug before building URLs.
  if [[ ! "${REPO}" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]]; then
    die "非法的 GitHub 仓库格式: ${REPO}（期望 owner/repo）"
  fi
}

# Detect host OS and CPU architecture, enforcing supported release targets.
detect_platform() {
  local raw_os raw_arch os arch
  raw_os="$(uname -s)"
  raw_arch="$(uname -m)"

  case "${raw_os}" in
    Darwin) os="darwin" ;;
    Linux)  os="linux" ;;
    *)      die "不支持的操作系统: ${raw_os}（仅支持 macOS 与 Linux）" ;;
  esac

  case "${raw_arch}" in
    arm64|aarch64) arch="arm64" ;;
    x86_64|amd64)  arch="amd64" ;;
    *)             die "不支持的 CPU 架构: ${raw_arch}（仅支持 arm64 与 amd64）" ;;
  esac

  # Release workflow publishes darwin/arm64 and linux/amd64 binaries only.
  case "${os}/${arch}" in
    darwin/arm64|linux/amd64) ;;
    *) die "暂无 ${os}/${arch} 的预编译 Release（当前仅发布 darwin/arm64 与 linux/amd64）" ;;
  esac

  printf '%s/%s\n' "${os}" "${arch}"
}

# Validate required external tools, target path safety, and write permissions before network/disk writes.
preflight_checks() {
  local cmd missing=()
  for cmd in curl tar mktemp awk install; do
    if ! command -v "${cmd}" >/dev/null 2>&1; then
      missing+=("${cmd}")
    fi
  done
  if ! command -v sha256sum >/dev/null 2>&1 && ! command -v shasum >/dev/null 2>&1; then
    missing+=("sha256sum/shasum")
  fi
  if [ "${#missing[@]}" -gt 0 ]; then
    die "缺少依赖命令: ${missing[*]}"
  fi

  # Guard against empty, relative, root, or traversal paths in INSTALL_DIR.
  if [ -z "${INSTALL_DIR}" ]; then
    die "安装目录不能为空"
  fi
  # Strip trailing slashes while preserving "/" so root check catches "//" too.
  while [ "${#INSTALL_DIR}" -gt 1 ] && [[ "${INSTALL_DIR}" == */ ]]; do
    INSTALL_DIR="${INSTALL_DIR%/}"
  done
  if [[ "${INSTALL_DIR}" != /* ]]; then
    die "安装目录必须是绝对路径: ${INSTALL_DIR}"
  fi
  if [ "${INSTALL_DIR}" = "/" ]; then
    die "禁止将根目录作为安装目录"
  fi
  if [[ "${INSTALL_DIR}" =~ (^|/)\.\.(/|$) ]]; then
    die "安装目录包含非法路径跳转: ${INSTALL_DIR}"
  fi

  local target_path="${INSTALL_DIR}/${BINARY_NAME}"
  if [ -d "${target_path}" ]; then
    die "目标路径已存在同名目录，无法覆盖安装: ${target_path}"
  fi

  if [ -e "${INSTALL_DIR}" ] && [ ! -d "${INSTALL_DIR}" ]; then
    die "安装目录路径存在但不是目录: ${INSTALL_DIR}"
  fi

  if [ -d "${INSTALL_DIR}" ]; then
    if [ ! -w "${INSTALL_DIR}" ]; then
      if [ "${DRY_RUN}" -eq 1 ]; then
        warn "当前对 ${INSTALL_DIR} 无写权限；实际安装时请使用 sudo 或指定 --install-dir"
      else
        die "对目标目录 ${INSTALL_DIR} 无写权限，请使用 sudo 运行（例如 sudo $0）或通过 --install-dir 指定可写目录"
      fi
    fi
  else
    # The missing directories are created below the closest one that exists, so that one must be writable.
    local parent_dir
    parent_dir="$(dirname "${INSTALL_DIR}")"
    while [ ! -e "${parent_dir}" ]; do
      parent_dir="$(dirname "${parent_dir}")"
    done
    if [ ! -d "${parent_dir}" ] || [ ! -w "${parent_dir}" ]; then
      if [ "${DRY_RUN}" -eq 1 ]; then
        warn "目标目录 ${INSTALL_DIR} 不存在且当前无权限创建；实际安装时请使用 sudo 或先创建目录"
      else
        die "目标目录 ${INSTALL_DIR} 不存在且上级目录 ${parent_dir} 不可写，请先创建目录或使用 sudo 运行"
      fi
    fi
  fi
}

# Resolve "latest" tag via GitHub Releases HTTP redirect to avoid API rate limits.
resolve_tag() {
  local requested="$1"
  if [ "${requested}" != "latest" ]; then
    printf '%s\n' "${requested}"
    return
  fi

  local latest_url effective_url tag
  latest_url="https://github.com/${REPO}/releases/latest"
  effective_url="$(curl -fsSLI --proto '=https' --tlsv1.2 -o /dev/null -w '%{url_effective}' "${latest_url}")" \
    || die "无法解析最新 Release 版本（请求失败: ${latest_url}）"

  tag="${effective_url##*/}"
  if [[ ! "${tag}" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    die "解析到的最新 tag 格式异常: ${tag}（URL: ${effective_url}）"
  fi
  printf '%s\n' "${tag}"
}

# Verify SHA-256 checksum of the downloaded archive against SHA256SUMS.
verify_sha256() {
  local sums_file="$1"
  local archive_path="$2"
  local archive_name
  archive_name="$(basename "${archive_path}")"

  local expected actual
  expected="$(awk -v name="${archive_name}" '($2 == name || $2 == "./" name) { print $1; exit }' "${sums_file}")"
  if [ -z "${expected}" ]; then
    die "SHA256SUMS 中未找到 ${archive_name} 的校验值"
  fi
  if [[ ! "${expected}" =~ ^[0-9a-fA-F]{64}$ ]]; then
    die "SHA256SUMS 中的校验值格式非法: ${expected}"
  fi

  if command -v sha256sum >/dev/null 2>&1; then
    actual="$(sha256sum "${archive_path}" | awk '{print $1}')"
  else
    actual="$(shasum -a 256 "${archive_path}" | awk '{print $1}')"
  fi

  if [ "${expected}" != "${actual}" ]; then
    die "SHA-256 校验失败（期望 ${expected}，实际 ${actual}）"
  fi
}

# Download archive and checksums, verify integrity, and atomically install into INSTALL_DIR.
install_release() {
  local tag="$1"
  local os="$2"
  local arch="$3"
  local ver_no_v="${tag#v}"
  local archive_name="${BINARY_NAME}_${ver_no_v}_${os}_${arch}.tar.gz"
  local base_url="https://github.com/${REPO}/releases/download/${tag}"
  local archive_url="${base_url}/${archive_name}"
  local sums_url="${base_url}/SHA256SUMS"
  local target_path="${INSTALL_DIR}/${BINARY_NAME}"

  if [ "${DRY_RUN}" -eq 1 ]; then
    log "[dry-run] 目标平台: ${os}/${arch}"
    log "[dry-run] 目标版本: ${tag}"
    log "[dry-run] 下载包 URL: ${archive_url}"
    log "[dry-run] 校验和 URL: ${sums_url}"
    log "[dry-run] 安装路径: ${target_path}"
    return
  fi

  TMP_DIR="$(mktemp -d)"
  local archive_path="${TMP_DIR}/${archive_name}"
  local sums_path="${TMP_DIR}/SHA256SUMS"
  local extract_dir="${TMP_DIR}/extract"
  mkdir -p "${extract_dir}"

  log "正在下载 ${archive_url} ..."
  curl -fsSL --proto '=https' --tlsv1.2 -o "${archive_path}" "${archive_url}" \
    || die "下载失败（请检查版本号 ${tag} 是否存在以及网络连通性）"

  log "正在下载校验文件 SHA256SUMS ..."
  curl -fsSL --proto '=https' --tlsv1.2 -o "${sums_path}" "${sums_url}" \
    || die "下载 SHA256SUMS 失败"

  log "正在校验 SHA-256 ..."
  verify_sha256 "${sums_path}" "${archive_path}"

  tar -xzf "${archive_path}" -C "${extract_dir}" "${BINARY_NAME}" \
    || die "解压 ${archive_name} 失败"

  local extracted_bin="${extract_dir}/${BINARY_NAME}"
  if [ ! -f "${extracted_bin}" ] || [ ! -s "${extracted_bin}" ]; then
    die "压缩包内未找到有效的 ${BINARY_NAME} 可执行文件"
  fi

  if [ ! -d "${INSTALL_DIR}" ]; then
    mkdir -p "${INSTALL_DIR}"
  fi

  # Stage into a same-directory temp file first so mv replaces the target atomically.
  local staged_target
  staged_target="$(mktemp "${INSTALL_DIR}/.${BINARY_NAME}.tmp.XXXXXX")"
  if ! install -m 0755 "${extracted_bin}" "${staged_target}"; then
    rm -f -- "${staged_target}"
    die "写入临时安装文件失败: ${staged_target}"
  fi
  if ! mv -f "${staged_target}" "${target_path}"; then
    rm -f -- "${staged_target}"
    die "原子替换目标文件失败: ${target_path}"
  fi

  log "安装完成: ${target_path}"
  if installed_ver="$("${target_path}" version 2>/dev/null)"; then
    log "当前版本: ${installed_ver}"
  fi
}

# Script entrypoint: parse options, run preflight checks, resolve version, and install.
main() {
  trap cleanup EXIT

  parse_args "$@"
  local platform os arch resolved_tag
  platform="$(detect_platform)"
  os="${platform%/*}"
  arch="${platform#*/}"

  preflight_checks
  resolved_tag="$(resolve_tag "${VERSION}")"
  install_release "${resolved_tag}" "${os}" "${arch}"
}

main "$@"
