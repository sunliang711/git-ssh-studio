# shellcheck shell=sh
# 只读探测，由 ops-studio 运行。ok_set、ok_row 由 ops-studio 提供，读不到的值不输出。

marker='Managed by tools/apt-source.sh'
backup_file=/etc/apt/.opsctl-apt-source.bak

if ! command -v apt-get >/dev/null 2>&1 || [ ! -r /etc/os-release ]; then
    ok_set supported false
    exit 0
fi

# shellcheck disable=SC1091
. /etc/os-release
distro=${ID:-}
codename=${VERSION_CODENAME:-}

case "$distro" in
    debian | ubuntu) ;;
    *)
        ok_set supported false
        exit 0
        ;;
esac

if [ -z "$codename" ]; then
    ok_set supported false
    exit 0
fi

ok_set supported true
ok_set distro "$distro"
ok_set codename "$codename"

if [ "$distro" = debian ] && [ -f /etc/apt/sources.list.d/debian.sources ]; then
    format=deb822
    source_file=/etc/apt/sources.list.d/debian.sources
elif [ "$distro" = ubuntu ] && [ -f /etc/apt/sources.list.d/ubuntu.sources ]; then
    format=deb822
    source_file=/etc/apt/sources.list.d/ubuntu.sources
else
    format=list
    source_file=/etc/apt/sources.list
fi

ok_set format "$format"
ok_set source_file "$source_file"

if [ -f "$backup_file" ]; then
    ok_set has_backup true
else
    ok_set has_backup false
fi

if [ -r "$source_file" ]; then
    if grep -Fqs "$marker" "$source_file"; then
        ok_set managed true
    else
        ok_set managed false
    fi

    if [ "$format" = deb822 ]; then
        uri=$(awk '
            /^[[:space:]]*URIs:[[:space:]]*/ {
                val = $2
                if (first == "") first = val
                if (val !~ /security/) { main = val; exit }
            }
            END { print (main != "" ? main : first) }
        ' "$source_file")
    else
        uri=$(awk '
            /^[[:space:]]*#/ || /^[[:space:]]*$/ { next }
            $1 == "deb" {
                for (i = 2; i <= NF; i++) {
                    if ($i ~ /^\[/) {
                        while (i <= NF && $i !~ /\]$/) i++
                        continue
                    }
                    u = $i
                    if (first == "") first = u
                    if (u !~ /security/) { main = u; exit }
                    break
                }
            }
            END { print (main != "" ? main : first) }
        ' "$source_file")
    fi

    if [ -n "$uri" ]; then
        ok_set current_uri "$uri"
        case "$uri" in
            *://deb.debian.org/* | *://archive.ubuntu.com/* | *://ports.ubuntu.com/* | *://security.debian.org/* | *://security.ubuntu.com/*)
                mirror=official ;;
            *://mirrors.tuna.tsinghua.edu.cn/*)
                mirror=tuna ;;
            *://mirrors.aliyun.com/*)
                mirror=aliyun ;;
            *://mirrors.ustc.edu.cn/*)
                mirror=ustc ;;
            *://mirrors.cloud.tencent.com/*)
                mirror=tencent ;;
            *)
                mirror=custom ;;
        esac
        ok_set mirror "$mirror"
    fi
else
    ok_set managed false
fi
