# shellcheck shell=sh
# 只读探测，由 ops-studio 运行。ok_set、ok_row 由 ops-studio 提供，读不到的值不输出。

marker='Managed by tools/enableSudo.sh'
sudoers_dir=/etc/sudoers.d

if command -v sudo >/dev/null 2>&1; then
    ok_set installed true
else
    ok_set installed false
fi

if command -v visudo >/dev/null 2>&1; then
    ok_set visudo true
else
    ok_set visudo false
fi

cur_user=$(id -un 2>/dev/null || true)
[ -n "$cur_user" ] && ok_set current_user "$cur_user"

if [ "$(id -u)" -eq 0 ]; then
    ok_set current_nopasswd true
elif command -v sudo >/dev/null 2>&1 && sudo -n true >/dev/null 2>&1; then
    ok_set current_nopasswd true
else
    ok_set current_nopasswd false
fi

# /etc/sudoers.d 通常只对 root 可读
[ "$(id -u)" -eq 0 ] || exit 0

managed_count=0
seen_users=''

scan_sudoers_file() {
    file=$1
    [ -f "$file" ] || return 0
    base=${file##*/}
    case "$base" in
        .* | *~ | *.bak | README | *.*) return 0 ;;
    esac
    if grep -Fqs "$marker" "$file"; then
        managed=true
    else
        managed=false
    fi
    users=$(awk '
        /^[[:space:]]*#/ || /^[[:space:]]*$/ { next }
        /^[[:space:]]*%/ { next }
        /NOPASSWD:[[:space:]]*ALL/ {
            u = $1
            if (u ~ /^[a-z_][a-z0-9_-]*$/) print u
        }
    ' "$file")
    for u in $users; do
        case " $seen_users " in
            *" $u "*) continue ;;
        esac
        seen_users="$seen_users $u"
        if [ "$managed" = true ]; then
            managed_count=$((managed_count + 1))
        fi
        ok_row users "$u" "$file" "$managed"
    done
}

if [ -d "$sudoers_dir" ]; then
    for file in "$sudoers_dir"/opsctl-*; do
        scan_sudoers_file "$file"
    done
    for file in "$sudoers_dir"/*; do
        scan_sudoers_file "$file"
    done
fi
ok_set managed_count "$managed_count"
