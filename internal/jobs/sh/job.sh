# Runs the steps apart from any SSH session, then reads the new state with the same rights. The result ends with
# "done", so that a cut-off one can be told apart.
D=${0%/*}
# However often this is started, the steps run once.
(set -C; : >"$D/started") 2>/dev/null || exit 0
. "$D/lib.sh"
. "$D/functions.sh"
echo "$$ $(start_time $$)" >"$D/pid"
sh "$D/steps.sh" </dev/null >>"$D/log" 2>&1
code=$?
{
  say "code $code"
  probes
  say done
} >"$D/result"
