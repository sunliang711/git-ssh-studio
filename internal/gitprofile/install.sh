#!/bin/sh
# opsctl 导出的 Git 档案安装脚本，适用于 macOS 和 Linux。用法见 sh install.sh --help

# Behave like sh when started as "zsh install.sh".
[ -z "$ZSH_VERSION" ] || emulate sh
SELF=$0

usage() {
  cat <<'TEXT'
用法: sh install.sh [选项]

把这份 Git 档案安装到当前用户。修改前会先备份，出错会恢复原样。

  --dry-run   只检查并说明会做什么，不修改任何文件
  --replace   ~/.gitconfig 里有盖住档案的设置时，直接删掉，改用档案的值
  --keep      保留 ~/.gitconfig 里原有的设置，不询问
  --help      显示这段说明

不带选项时，遇到会盖住档案的设置会先问你。
TEXT
}

say() { printf '%s\n' "$*"; }
fail() { printf '错误：%s\n' "$*" >&2; exit 1; }
warn() { say "  - $*" >> "$T/warnings"; }

# ask_git FILE ARGS...: read one config file without following its includes.
ask_git() {
  file=$1
  shift
  git config --file "$file" --no-includes "$@" </dev/null
}

git_at_least() {
  set -- "$1" "$2" $(git --version | sed 's/^git version //; s/[^0-9.].*//; s/\./ /g')
  [ "${3:-0}" -gt "$1" ] || { [ "${3:-0}" -eq "$1" ] && [ "${4:-0}" -ge "$2" ]; }
}

# compare NAME [identity]: note a setting in ~/.gitconfig that would win over the profile. "identity"
# marks settings that also differ per folder or repository, where even an equal value gets in the way.
compare() {
  if ! have=$(ask_git "$T/main" --get-all "$1"); then
    # Another file included by ~/.gitconfig may still win. Old versions of git cannot tell.
    from=$(git config --file "$MAIN" --includes --show-origin --get "$1" </dev/null 2>/dev/null | sed -n '1s/^file:\([^	]*\)	.*/\1/p')
    if [ -n "$from" ] && ! is_profile "$from"; then
      warn "$1 在 ~/.gitconfig 引入的 $from 里也有设置，会盖住档案的值"
    fi
    return 0
  fi
  want=$(ask_git "$SRC/profile.gitconfig" --get-all "$1")
  if [ "$have" = "$want" ] && [ -z "$2" ]; then return 0; fi
  note=
  if [ -n "$2" ]; then note="（会盖住按目录或仓库切换的身份）"; fi
  say "$1" >> "$T/keys"
  say "  - $1 = $(printf '%s' "$have" | tr '\n' ' ' | sed 's#://[^/@ ]*@#://***@#g')$note" >> "$T/conflicts"
}

# included VALUE: the file that an include.path of ~/.gitconfig stands for.
included() {
  case $1 in
    "~/"*) say "$HOME/${1#"~/"}" ;;
    /*) say "$1" ;;
    *) say "$HOME/$1" ;;
  esac
}

# linked FILE: does FILE already include the profile?
linked() {
  ask_git "$1" --get-all include.path > "$T/includes" 2>/dev/null
  while IFS= read -r p; do
    if [ "$(included "$p")" = "$DEST/profile.gitconfig" ]; then return 0; fi
  done < "$T/includes"
  return 1
}

# replace_includes FILE: where FILE includes a profile in another folder, include this one instead. The line
# in effect, which is the last, keeps its place and the others go.
replace_includes() {
  ask_git "$1" --get-all include.path > "$T/includes" 2>/dev/null
  : > "$T/old"
  while IFS= read -r p; do
    old=$(included "$p")
    if [ "$old" = "$DEST/profile.gitconfig" ] || ! is_profile "$old"; then continue; fi
    pattern="^$(printf '%s' "$p" | sed 's/[][\.*^$+?(){}|]/\\&/g')\$"
    say "$pattern" >> "$T/old"
    say "现在用的是 ${old%/*} 里的档案，会改用新目录。旧目录里的 profile.gitconfig 和 files 不会自动删除，确认没问题后可以自己清理。"
  done < "$T/includes"
  if [ -s "$T/old" ] && ! linked "$1"; then
    ask_git "$1" --replace-all include.path "~/$DIR/profile.gitconfig" "$(sed -n '$p' "$T/old")" || return 1
  fi
  while IFS= read -r pattern; do
    if ask_git "$1" --get-all include.path "$pattern" >/dev/null; then
      ask_git "$1" --unset-all include.path "$pattern" || return 1
    fi
  done < "$T/old"
}

# is_profile FILE: was FILE generated from a profile?
is_profile() { grep -q '^@marker@' "$1" 2>/dev/null; }

# @put@

# same STAGED INSTALLED
same() { [ -f "$2" ] && [ "$(cat "$1"; echo .)" = "$(cat "$2"; echo .)" ]; }

check_settings() {
  :
  # @settings@
}

check_requirements() {
  :
  # @requirements@
}

restore() {
  for f in "$SRC"/files/*; do
    if [ -f "$f" ]; then rm -f "$DEST/files/${f##*/}"; fi
  done
  rm -f "$DEST/profile.gitconfig"
  if [ -d "$BACKUP/git" ]; then cp -Rp "$BACKUP/git/." "$DEST/"; fi
  if [ -f "$BACKUP/gitconfig" ]; then put "$MAIN" "$BACKUP/gitconfig"; else rm -f "$MAIN"; fi
  fail "$1，已恢复原样"
}

main() {
  DRY= CHOICE=
  for arg in "$@"; do
    case $arg in
      --dry-run) DRY=1 ;;
      --replace) CHOICE=replace ;;
      --keep) CHOICE=keep ;;
      -h | --help) usage; exit 0 ;;
      *) usage >&2; exit 2 ;;
    esac
  done

  umask 077
  unset GIT_DIR GIT_WORK_TREE GIT_CONFIG GIT_CONFIG_GLOBAL
  SRC=$(cd "$(dirname "$SELF")" && pwd) || fail "找不到脚本所在的目录"
  [ -f "$SRC/profile.gitconfig" ] || fail "没找到 profile.gitconfig，请把压缩包完整解压后再运行"
  command -v git >/dev/null 2>&1 || fail "这台机器没有安装 git"
  [ -n "$HOME" ] && [ -d "$HOME" ] || fail "找不到主目录"
  cd / || fail "无法访问根目录"
  MAIN=$HOME/.gitconfig
  DIR=@dir@
  DEST=$HOME/$DIR
  T=$(mktemp -d "${TMPDIR:-/tmp}/opsctl.XXXXXX") || fail "无法创建临时目录"
  trap 'rm -rf "$T"' EXIT
  trap 'exit 130' INT TERM

  # Work out the new ~/.gitconfig on a copy.
  : > "$T/main"
  if [ -e "$MAIN" ]; then cat "$MAIN" > "$T/main" || fail "~/.gitconfig 无法读取"; fi
  : > "$T/keys"; : > "$T/conflicts"; : > "$T/warnings"
  ask_git "$T/main" --list >/dev/null 2>&1 || fail "~/.gitconfig 或它引入的文件有语法错误，请先修好。未做任何修改"
  ask_git "$SRC/profile.gitconfig" --list >/dev/null 2>&1 || fail "profile.gitconfig 不完整，请重新导出"
  check_settings
  check_requirements

  say "把 Git 档案安装到 $DEST"
  if [ -s "$T/warnings" ]; then
    say "这些设置在这台机器上可能不起作用："
    cat "$T/warnings"
  fi
  if [ -s "$T/conflicts" ]; then
    say "~/.gitconfig 里的这些设置会盖住档案的值："
    cat "$T/conflicts"
    if [ -z "$CHOICE$DRY" ] && [ -t 0 ]; then
      printf '要删掉它们，改用档案的值吗？[y/N] '
      read -r answer
      case $answer in [yY]*) CHOICE=replace ;; esac
    fi
    if [ "$CHOICE" = replace ]; then
      while IFS= read -r key; do
        ask_git "$T/main" --unset-all "$key" || fail "无法删除 $key，未做任何修改"
      done < "$T/keys"
      say "会删掉这些原有设置。"
    else
      say "会保留这些原有设置。想改用档案的值，运行 sh install.sh --replace"
    fi
  fi
  replace_includes "$T/main" || fail "无法替换 ~/.gitconfig 里引入旧档案的那一行，未做任何修改"
  if linked "$T/main"; then
    case $(ask_git "$T/main" --list | sed -n 1p) in
      include.path=*) ;;
      *) say "注意：~/.gitconfig 里引入档案的那一行不在最前面，写在它前面的同名设置会被档案覆盖。" ;;
    esac
  else
    {
      printf '[include]\n\tpath = ~/%s/profile.gitconfig\n' "$DIR"
      if [ -s "$T/main" ]; then say ""; cat "$T/main"; fi
    } > "$T/new" && mv "$T/new" "$T/main" || fail "无法准备新的 ~/.gitconfig"
  fi

  # What is different from what is installed?
  : > "$T/todo"
  for f in "$SRC"/files/*; do
    if [ -f "$f" ] && ! same "$f" "$DEST/files/${f##*/}"; then say "  写入 ~/$DIR/files/${f##*/}" >> "$T/todo"; fi
  done
  # Only a folder that already holds a profile is known to contain nothing else.
  OWNED=
  if is_profile "$DEST/profile.gitconfig"; then OWNED=1; fi
  for f in "$DEST"/files/*; do
    if [ -n "$OWNED" ] && [ -f "$f" ] && [ ! -f "$SRC/files/${f##*/}" ]; then say "  删除不再使用的 ~/$DIR/files/${f##*/}" >> "$T/todo"; fi
  done
  same "$SRC/profile.gitconfig" "$DEST/profile.gitconfig" || say "  写入 ~/$DIR/profile.gitconfig" >> "$T/todo"
  same "$T/main" "$MAIN" || say "  修改 ~/.gitconfig" >> "$T/todo"
  if [ ! -s "$T/todo" ]; then
    say "已经是最新的，没有需要修改的文件。"
    exit 0
  fi
  if [ -n "$DRY" ]; then say "将会："; else say "正在："; fi
  cat "$T/todo"
  if [ -n "$DRY" ]; then
    say "这次只是检查，没有修改任何文件。"
    exit 0
  fi

  BACKUP=$DEST-backups/$(date +%Y%m%d-%H%M%S)-$$
  mkdir -p "$BACKUP" || fail "无法创建备份目录，未做任何修改"
  if [ -e "$MAIN" ]; then cp -p "$MAIN" "$BACKUP/gitconfig" || fail "备份失败，未做任何修改"; fi
  if [ -d "$DEST" ]; then
    mkdir "$BACKUP/git" && cp -Rp "$DEST/." "$BACKUP/git/" || fail "备份失败，未做任何修改"
  fi

  # ~/.gitconfig comes last, so it never points at files that are not there yet.
  for f in "$SRC"/files/*; do
    if [ -f "$f" ]; then put "$DEST/files/${f##*/}" "$f" || restore "写入附属文件失败"; fi
  done
  put "$DEST/profile.gitconfig" "$SRC/profile.gitconfig" || restore "写入档案失败"
  put "$MAIN" "$T/main" || restore "写入 ~/.gitconfig 失败"
  git config --file "$MAIN" --includes --list </dev/null >/dev/null 2>&1 || restore "写入后校验失败"
  for f in "$DEST"/files/*; do
    if [ -n "$OWNED" ] && [ -f "$f" ] && [ ! -f "$SRC/files/${f##*/}" ]; then rm -f "$f"; fi
  done
  say "安装完成。原来的文件备份在 $BACKUP"
}

main "$@"
