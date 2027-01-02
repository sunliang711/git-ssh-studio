# poll.sh OFFSET LIMIT: report new output, whether the job still runs, and its result once it is complete.
D=${0%/*}
. "$D/lib.sh"
. "$D/functions.sh"
# The process is looked at first: if it is gone, whatever it wrote is there by now.
alive=no
pid=
began=
read -r pid began <"$D/pid"
if systemctl is-active --quiet "$UNIT" 2>/dev/null; then
  alive=yes
elif [ -n "$pid" ] && running "$pid" "$began"; then
  alive=yes
fi
# Without a pid the steps have not begun, even if job.sh is already there.
[ -n "$pid" ] || say unstarted
say "alive $alive"
say "size $(($(wc -c <"$D/log")))"
tail -c "+$(($1 + 1))" "$D/log" | head -c "$2" | emit log
[ "$(tail -n 1 "$D/result")" = "$M done" ] && emit result <"$D/result"
say done
