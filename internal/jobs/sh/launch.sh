# Starts job.sh so that it outlives the SSH connection.
D=${0%/*}
. "$D/lib.sh"
apart() {
  if command -v setsid >/dev/null 2>&1; then
    setsid sh "$D/job.sh" </dev/null >/dev/null 2>&1 &
  else
    nohup sh "$D/job.sh" </dev/null >/dev/null 2>&1 &
  fi
}
if [ "$(id -u)" = 0 ] && [ -d /run/systemd/system ] && command -v systemd-run >/dev/null 2>&1; then
  systemd-run --quiet --collect --unit="$UNIT" sh "$D/job.sh" </dev/null >/dev/null 2>&1 || apart
else
  apart
fi
i=0
while [ ! -e "$D/started" ] && [ $i -lt 50 ]; do
  sleep 0.1 2>/dev/null || sleep 1
  i=$((i + 1))
done
