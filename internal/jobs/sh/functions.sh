# start_time PID tells a process apart from a later one with the same number.
start_time() {
  if [ -d /proc/self ]; then
    sed 's/.*) //' "/proc/$1/stat" 2>/dev/null | cut -d ' ' -f 20
  else
    # Without the padding, which does not survive being read back.
    echo $(ps -o lstart= -p "$1")
  fi
}
