# Facts every computer has. Whatever cannot be read is left out.
case $(uname -s) in
  Linux)
    [ -r /etc/os-release ] && ok_set os "$(. /etc/os-release && printf '%s' "${PRETTY_NAME:-$NAME}")"
    read -r up _ </proc/uptime && ok_set uptime "${up%%.*}"
    while read -r key value _; do
      case $key in
        MemTotal:) ok_set memory_total "$((value * 1024))" ;;
        MemAvailable:) ok_set memory_available "$((value * 1024))" ;;
      esac
    done </proc/meminfo
    for f in /etc/machine-id /var/lib/dbus/machine-id; do
      [ -s "$f" ] && ok_set machine_id "$(cat "$f")" && break
    done
    container=false
    if [ -e /.dockerenv ] || [ -e /run/.containerenv ] || [ -s /run/systemd/container ] ||
      { [ -d /proc/vz ] && [ ! -d /proc/bc ]; } || grep -q ' /proc/[^ ]* fuse\.lxcfs ' /proc/mounts ||
      systemd-detect-virt --container --quiet 2>/dev/null; then
      container=true
    fi
    ok_set container "$container"
    ;;
  Darwin)
    ok_set os "macOS $(sw_vers -productVersion)"
    boot=$(sysctl -n kern.boottime)
    boot=${boot#*sec = }
    ok_set uptime "$(($(date +%s) - ${boot%%,*}))"
    ok_set memory_total "$(sysctl -n hw.memsize)"
    ok_set machine_id "$(ioreg -rd1 -c IOPlatformExpertDevice | sed -n 's/.*"IOPlatformUUID" = "\(.*\)"/\1/p')"
    ok_set container false
    ;;
esac
ok_set system "$(uname -s)"
ok_set kernel "$(uname -r)"
ok_set arch "$(uname -m)"
ok_set cpus "$(getconf _NPROCESSORS_ONLN)"
df -Pk / | {
  read -r _
  read -r _ total _ free _
  ok_set disk_total "$((total * 1024))"
  ok_set disk_free "$((free * 1024))"
}
ok_set user "$(id -un)"
ok_set ssh_client_ip "${SSH_CONNECTION%% *}"
