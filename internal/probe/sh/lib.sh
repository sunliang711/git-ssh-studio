# Functions for probe scripts. A probe only reads, and reports with ok_set and ok_row. Variables that start with
# "ok_" belong to them.
LC_ALL=C
export LC_ALL
PATH="$PATH:/usr/sbin:/sbin"
TAB=$(printf '\t')
CR=$(printf '\r')
NL='
'

# one_line TEXT: set $ok_line to the text without tabs and line breaks.
one_line() {
  ok_line=$1
  case $ok_line in
    *"$TAB"* | *"$CR"* | *"$NL"*) ok_line=$(printf '%s' "$ok_line" | tr '\t\r\n' '   ') ;;
  esac
}

# ok_set KEY VALUE
ok_set() {
  one_line "$2"
  say "set $1$TAB$ok_line"
}

# ok_row TABLE VALUE...
ok_row() {
  ok_cells="row $1"
  shift
  for ok_cell in "$@"; do
    one_line "$ok_cell"
    ok_cells="$ok_cells$TAB$ok_line"
  done
  say "$ok_cells"
}

# run_probe ID SECONDS [COMMAND...]: run one probe on its own, and report which of the commands are missing. What it
# prints goes through a file, so that a command it left hanging does not keep the connection open.
run_probe() {
  limit=
  command -v timeout >/dev/null 2>&1 && limit="timeout $2"
  (cd "$D/$1" && exec $limit sh ../child.sh) </dev/null >"$D/$1.out" 2>"$D/$1.err"
  code=$?
  one_line "$(head -n 1 "$D/$1.err" | cut -c 1-200)"
  say "probe $1"
  cat "$D/$1.out"
  echo
  shift 2
  for name in "$@"; do
    command -v "$name" >/dev/null 2>&1 || say "missing $name"
  done
  say "exit $code $ok_line"
}
