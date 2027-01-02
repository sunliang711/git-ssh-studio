# running PID START_TIME: whether the process still runs. Root processes can be hidden from other users, who then
# only learn that they may not send them a signal.
running() {
  now=$(start_time "$1")
  if [ -n "$now" ]; then
    [ "$now" = "$2" ]
  else
    case $(kill -0 "$1" 2>&1 && echo permitted) in
      *ermitted*) return 0 ;;
    esac
    return 1
  fi
}

# start_time PID tells a process apart from a later one with the same number.
start_time() {
  if [ -d /proc/self ]; then
    sed 's/.*) //' "/proc/$1/stat" 2>/dev/null | cut -d ' ' -f 20
  else
    # Without the padding, which does not survive being read back.
    echo $(ps -o lstart= -p "$1")
  fi
}
