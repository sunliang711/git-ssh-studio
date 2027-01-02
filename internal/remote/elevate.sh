# elevate FILE [password]: run the script FILE as root. With "password", sudo may read one from standard input.
# It reports "privilege root|sudo|password|none" and, when the password did not help, "sudo wrong|denied|failed".
# The result is 0 when FILE ran, whatever became of it. FILE never sees the password.
elevate() {
  if [ "$(id -u)" = 0 ]; then
    say privilege root
    sh "$1" </dev/null
    return 0
  fi
  if ! command -v sudo >/dev/null 2>&1; then
    say privilege none
    return 1
  fi
  # -k ignores earlier logins: sudo then always reads the password, and never leaves it to FILE.
  LC_ALL=C sudo -k -n sh -c ': > "$1.ran"; exec sh "$1"' sh "$1" </dev/null 2>"$1.err"
  if [ -e "$1.ran" ]; then
    say privilege sudo
    return 0
  fi
  if [ "${2:-}" = password ]; then
    # Standard input ends after the password, so sudo cannot try a second time.
    LC_ALL=C sudo -k -S -p '' sh -c ': > "$1.ran"; exec sh "$1" </dev/null' sh "$1" 2>"$1.err"
    if [ -e "$1.ran" ]; then
      say privilege password
      return 0
    fi
  fi
  case $(cat "$1.err") in
    *"not in the sudoers"* | *"not allowed to"* | *"may not run sudo"* | *"afraid I can't do that"*)
      say privilege none
      say sudo denied
      return 1 ;;
  esac
  say privilege password
  if [ "${2:-}" = password ]; then
    case $(cat "$1.err") in
      *"incorrect password"* | *"try again"* | *"no password was provided"* | *"uthentication fail"* | *"ncorrect authentication"*)
        say sudo wrong ;;
      *) say "sudo failed $(head -n 1 "$1.err")" ;;
    esac
  fi
  return 1
}
