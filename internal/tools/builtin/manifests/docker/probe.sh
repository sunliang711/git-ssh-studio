# shellcheck shell=sh
# 只读探测，由 ops-studio 运行。ok_set、ok_row 由 ops-studio 提供，读不到的值不输出。

daemon_json=/etc/docker/daemon.json
marker_file=/etc/docker/daemon.json.managed-by-opsctl

if [ -d /run/systemd/system ]; then
    ok_set systemd true
else
    ok_set systemd false
fi

arch=$(uname -m 2>/dev/null || true)
[ -n "$arch" ] && ok_set arch "$arch"

pkg_format=unsupported
if [ -r /etc/os-release ]; then
    # shellcheck disable=SC1091
    . /etc/os-release
    [ -n "${ID:-}" ] && ok_set os_id "$ID"
    [ -n "${VERSION_ID:-}" ] && ok_set os_version_id "$VERSION_ID"
    [ -n "${VERSION_CODENAME:-}" ] && ok_set os_codename "$VERSION_CODENAME"

    case "${ID:-}" in
        debian | ubuntu)
            command -v apt-get >/dev/null 2>&1 && pkg_format=deb
            ;;
        rhel | centos | rocky | almalinux | fedora)
            command -v dnf >/dev/null 2>&1 && pkg_format=rpm
            ;;
    esac
fi
ok_set pkg_format "$pkg_format"

if command -v docker >/dev/null 2>&1; then
    ok_set installed true
else
    ok_set installed false
fi

running=false
if command -v docker >/dev/null 2>&1; then
    if [ "$(id -u)" -eq 0 ]; then
        docker info >/dev/null 2>&1 && running=true
    elif [ -d /run/systemd/system ]; then
        systemctl is-active --quiet docker && running=true
    fi
fi
ok_set running "$running"

ver=
if command -v docker >/dev/null 2>&1; then
    if [ "$(id -u)" -eq 0 ]; then
        ver=$(docker version --format '{{.Server.Version}}' 2>/dev/null || true)
    fi
    if [ -z "$ver" ]; then
        ver=$(docker --version 2>/dev/null | sed -n 's/.*version \([0-9][0-9.]*\).*/\1/p')
    fi
fi
[ -n "$ver" ] && ok_set version "$ver"

if [ -f "$marker_file" ]; then
    ok_set managed true
else
    ok_set managed false
fi

if [ -r "$daemon_json" ]; then
    if command -v python3 >/dev/null 2>&1; then
        eval "$(python3 - "$daemon_json" <<'PY' 2>/dev/null || true
import json, shlex, sys
try:
    with open(sys.argv[1], 'r', encoding='utf-8') as f:
        d = json.load(f)
    opts = d.get('log-opts') or {}
    if isinstance(opts, dict):
        if opts.get('max-size'):
            print('log_max_size=' + shlex.quote(str(opts['max-size'])))
        if opts.get('max-file') is not None:
            print('log_max_file=' + shlex.quote(str(opts['max-file'])))
    mirrors = d.get('registry-mirrors') or []
    if isinstance(mirrors, list) and mirrors:
        print('mirrors=' + shlex.quote(','.join(str(m) for m in mirrors if m)))
except Exception:
    pass
PY
)"
    else
        log_max_size=$(sed -n 's/.*"max-size"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$daemon_json" | head -n 1)
        log_max_file=$(sed -n 's/.*"max-file"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$daemon_json" | head -n 1)
    fi
    if [ -n "${log_max_size:-}" ]; then ok_set log_max_size "$log_max_size"; fi
    if [ -n "${log_max_file:-}" ]; then ok_set log_max_file "$log_max_file"; fi
    if [ -n "${mirrors:-}" ]; then ok_set registry_mirrors "$mirrors"; fi
fi
exit 0
