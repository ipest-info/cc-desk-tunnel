#!/usr/bin/env bash
# Installs or upgrades the CC Desk Tunnel service on this machine from the sources of this project's repository,
# with no release archive and no prebuilt image. It can be run on its own,
#   sudo bash -c "$(curl -fsSL https://raw.githubusercontent.com/ipest-info/cc-desk-tunnel/main/deploy/install-source.sh)"
# in which case it clones a branch (CC_DESK_TUNNEL_REF, main by default; a tag also does) of the repository
# (CC_DESK_TUNNEL_REPO=OWNER/NAME, or any git URL in CC_DESK_TUNNEL_GIT_URL) into /opt/cc-desk-tunnel
# (CC_DESK_TUNNEL_DIR). Run again, it fetches the newest commit of the branch; a deployment that install.sh made
# there from a release is taken over with its configuration and data. Run from a checkout,
#   sudo bash deploy/install-source.sh
# it uses that checkout as it is. Either way the image is built here from those sources, and the service follows no
# releases, which would replace them: `sudo cc-desk-tunnel upgrade` fetches the branch again and builds it.
# It checks for what it needs and says how to install what is missing; it installs no system software and leaves
# the firewall, nginx and SSH alone. Its one addition to the host is the command `cc-desk-tunnel`.
set -euo pipefail
# The files checked out come out readable to the image's user, whatever root's umask is.
umask 022

REPO="${CC_DESK_TUNNEL_REPO:-ipest-info/cc-desk-tunnel}"
REF="${CC_DESK_TUNNEL_REF:-main}"
GIT_URL="${CC_DESK_TUNNEL_GIT_URL:-https://github.com/$REPO.git}"
TARGET="${CC_DESK_TUNNEL_DIR:-/opt/cc-desk-tunnel}"
# Run from a checkout (or another copy of the program), that copy is the one installed.
HERE=''
if [[ -n "${BASH_SOURCE[0]:-}" && -f "$(dirname -- "${BASH_SOURCE[0]}")/manage.sh" ]]; then
  HERE="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
fi
CONFIG="${PROXY_DEPLOY_CONFIG:-${HERE:-$TARGET}/.local/docker.env}"
STAGE=''
trap '[[ -z "$STAGE" ]] || rm -rf -- "$STAGE"' EXIT
# What it says is in Chinese, or in English where CC_DESK_TUNNEL_LANG=en asks for it, as with manage.sh: also in the
# language an installation here was set up in.
script_lang="${CC_DESK_TUNNEL_LANG:-$(sed -n "s/^SCRIPT_LANG='\(.*\)'$/\1/p" "$CONFIG" 2>/dev/null || true)}"
case "$script_lang" in en* | EN*) english=1 ;; *) english='' ;; esac
# say CHINESE ENGLISH: the line in the language chosen.
say() { if [[ -n "$english" ]]; then printf '%s\n' "$2"; else printf '%s\n' "$1"; fi; }
fail() { say "错误：$1" "Error: $2" >&2; exit 1; }
confirm() {
  local answer
  read -r -p "$(say "$1" "$2" | tr -d '\n') [Y/n]: " answer
  [[ -z "$answer" || "$answer" =~ ^[Yy] ]]
}
git_in() { local dir="$1"; shift; git -c safe.directory="$dir" -C "$dir" "$@"; }
# The program version in an apps/desktop/package.json given on standard input.
version_in() { sed -n 's/^ *"version": "\([0-9.]*\)",\{0,1\}$/\1/p' | head -n 1; }
version_of() { [[ ! -f "$1/apps/desktop/package.json" ]] || version_in < "$1/apps/desktop/package.json"; }
# Data written by a newer program may not be readable by an older one, as migrations only go forward: the sources
# are not installed over a deployment that has run a newer version, here or from the client.
check_version() {
  local upcoming="$1" data ran version
  shift
  data="$(sed -n "s/^DATA_DIR='\(.*\)'$/\1/p" "$CONFIG")"
  ran="$(head -n 1 "$data/program/current" 2>/dev/null || true)"
  for version in "$@" "$ran"; do
    [[ -z "$version" || -z "$upcoming" || "$(printf '%s\n' "$version" "$upcoming" | sort -V | tail -n 1)" = "$upcoming" ]] \
      || fail "这套部署运行过 $version 版，比要安装的 $upcoming 新；数据只能向前迁移，不换回旧版本。请等源码合并了 $version 之后再安装。" \
        "This deployment has run version $version, newer than the $upcoming to install; data migrates forward only, so it does not go back. Install once the sources have merged $version."
  done
}

main() {
  # Without arguments the installer asks its questions, builds the image, starts and prints a summary.
  (($#)) || set -- setup
  [[ "$1" = init || "$1" = setup ]] || fail "参数只接受 setup（默认）或 init …；其余操作请用 deploy/manage.sh。" \
    "Only setup (the default) or init … is taken; use deploy/manage.sh for everything else."
  [[ "$REPO" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || fail "CC_DESK_TUNNEL_REPO 应写成 所有者/仓库。" "CC_DESK_TUNNEL_REPO must be OWNER/NAME."
  [[ "$REF" =~ ^[A-Za-z0-9_][A-Za-z0-9_./-]*$ && "$REF" != *..* ]] \
    || fail "CC_DESK_TUNNEL_REF 不是分支或标签的名字。" "CC_DESK_TUNNEL_REF is not the name of a branch or tag."
  [[ -n "$GIT_URL" && "$GIT_URL" != -* ]] || fail "CC_DESK_TUNNEL_GIT_URL 不是 git 地址。" "CC_DESK_TUNNEL_GIT_URL is not a git URL."
  [[ "$(id -u)" = 0 ]] || fail "需要 root 权限，请在命令前加 sudo。" "Needs root: put sudo before the command."
  [[ "$(uname -s)" = Linux && "$(uname -m)" =~ ^(x86_64|aarch64)$ ]] \
    || fail "目前只支持 x86_64（amd64）和 aarch64（arm64）的 Linux。" "Only Linux on x86_64 (amd64) or aarch64 (arm64) is supported for now."
  # Piped from curl, the script itself is on standard input; the questions need the terminal. Without one (a
  # script answering for itself), standard input stays as it is.
  if [[ ! -t 0 ]] && (exec < /dev/tty) 2>/dev/null; then exec < /dev/tty; fi
  local id=''
  [[ ! -r /etc/os-release ]] || id="$(. /etc/os-release && echo "${ID:-}")"
  [[ "$id" = ubuntu ]] || say "提示：只在 Ubuntu 上验证过；其他发行版可以继续，遇到问题请参考部署手册。" \
    "Note: tested on Ubuntu only. Other distributions can go on; if something goes wrong, see the deployment manual."

  # What is missing is reported together with how to install it; nothing is installed from here.
  local missing=() packages=() tool
  for tool in git openssl; do
    command -v "$tool" >/dev/null || { missing+=("$tool"); packages+=("$tool"); }
  done
  command -v docker >/dev/null || { missing+=("Docker Engine"); packages+=(docker.io); }
  docker compose version >/dev/null 2>&1 || { missing+=("Docker Compose v2"); packages+=(docker-compose-v2); }
  if ((${#missing[@]})); then
    say "缺少以下组件：${missing[*]}" "Missing: ${missing[*]}" >&2
    if [[ "$id" = ubuntu ]]; then
      say "请先执行下面的命令安装，然后重新运行本脚本：" "Install them with the command below, then run this script again:" >&2
      echo "  sudo apt-get update && sudo apt-get install -y ${packages[*]}" >&2
    else
      say "请按发行版的方式安装后重新运行本脚本。Docker 的官方安装说明：https://docs.docker.com/engine/install/" \
        "Install them as your distribution does, then run this script again. Docker’s installation guide: https://docs.docker.com/engine/install/" >&2
    fi
    exit 1
  fi
  docker info >/dev/null 2>&1 || {
    say "Docker 已安装但没有运行。请先执行下面的命令，然后重新运行本脚本：" \
      "Docker is installed but not running. Run the command below, then run this script again:" >&2
    echo "  sudo systemctl enable --now docker" >&2
    exit 1
  }

  # The sources: the checkout this script is in; or the branch fetched into the checkout in the program directory,
  # or cloned beside it, to take its place once confirmed.
  local root="${HERE:-$TARGET}" source revision upcoming commit origin previous=''
  if [[ -n "$HERE" ]]; then
    source="$HERE" revision=HEAD origin="$HERE"
    [[ -e "$HERE/.git" ]] || revision=''
    upcoming="$(version_of "$HERE")"
  else
    origin="$GIT_URL ($REF)"
    if [[ -d "$TARGET/.git" ]]; then
      [[ -z "$(git_in "$TARGET" status --porcelain --untracked-files=no)" ]] \
        || fail "$TARGET 里有改过的文件，不覆盖它们；提交或还原后再运行本脚本（git -C $TARGET status）。" \
          "$TARGET has changed files, which are not overwritten; commit or revert them, then run this script again (git -C $TARGET status)."
      say "获取 $GIT_URL 的 $REF …" "Fetching $REF from ${GIT_URL}…"
      git_in "$TARGET" fetch -q --no-tags "$GIT_URL" "$REF" \
        || fail "获取失败。请检查这台机器能否访问这个仓库，以及分支是否存在。" "Fetching failed. Check that this machine can reach the repository and that the branch exists."
      source="$TARGET" revision="$(git_in "$TARGET" rev-parse FETCH_HEAD)"
    else
      [[ ! -e "$TARGET" || -f "$TARGET/deploy/manage.sh" || -z "$(ls -A "$TARGET" 2>/dev/null)" ]] \
        || fail "$TARGET 已存在且不是 CC Desk Tunnel 的程序目录。请换一个目录：CC_DESK_TUNNEL_DIR=/其他路径" \
          "$TARGET exists and is not a CC Desk Tunnel program folder. Choose another: CC_DESK_TUNNEL_DIR=/other/path"
      mkdir -p -- "$(dirname -- "$TARGET")"
      STAGE="$(mktemp -d "$TARGET.source-XXXXXX")"
      say "获取 $GIT_URL 的 $REF …" "Fetching $REF from ${GIT_URL}…"
      git clone -q --branch "$REF" -- "$GIT_URL" "$STAGE" \
        || fail "获取失败。请检查这台机器能否访问这个仓库，以及分支是否存在。" "Fetching failed. Check that this machine can reach the repository and that the branch exists."
      source="$STAGE" revision="$(git_in "$STAGE" rev-parse HEAD)"
    fi
    upcoming="$(git_in "$source" show "$revision:apps/desktop/package.json" | version_in)"
    # Sources from before this script build the image of a release and follow the releases.
    git_in "$source" grep -qF 'from-source)' "$revision" -- deploy/manage.sh \
      || fail "$REF 的 deploy/manage.sh 还不支持从源码安装，请换一个分支（CC_DESK_TUNNEL_REF）。" \
        "The deploy/manage.sh of $REF cannot install from the sources yet; choose another branch (CC_DESK_TUNNEL_REF)."
  fi
  commit="$([[ -n "$revision" ]] && git_in "$source" rev-parse --short "$revision" || echo '-')"

  if [[ -f "$CONFIG" ]]; then
    # This also checks the version of the program the sources replace.
    check_version "$upcoming" "$(version_of "$root")"
    say "检测到已有部署：${root}（程序版本 $(version_of "$root")）。" "Found a deployment in ${root} (program version $(version_of "$root"))."
    confirm "用 ${origin} 的源码（${upcoming} 版，提交 ${commit}）在本机构建并替换容器？数据、账号和配置保留" \
      "Build the sources of ${origin} (version ${upcoming}, commit ${commit}) here and replace the container? Data, accounts and configuration stay" \
      || exit 0
  elif [[ -n "$english" ]]; then
    cat <<NOTICE

About to build CC Desk Tunnel $upcoming (commit ${commit}) here from the sources of ${origin} and install it in ${root}. Before you go on, make sure that:
  · You control and trust this server: while connected, it can run any command as your Windows user.
  · You trust these sources: what they hold is what runs, with none of a release's checks.
  · The “Service token” shown at the end is as good as control of this server and of your Windows: don’t share it or a screenshot of it.
  · The firewall needs only the one TCP port listed at the end; no other port is to be opened for this project.
  · Building the image takes a few minutes, downloading system packages, Node.js, Claude Code and npm dependencies.
  · This project is written mostly by AI and has had no professional security audit; see https://github.com/$REPO/blob/main/README.en.md#security

NOTICE
    confirm "继续安装？" "Go on with the install?" || exit 0
  else
    cat <<NOTICE

即将用 ${origin} 的源码在本机构建 CC Desk Tunnel ${upcoming}（提交 ${commit}），安装到 ${root}。继续之前请确认：
  · 这台服务器由你自己控制且可信：连接期间它能以你的 Windows 用户身份执行任意命令。
  · 这份源码是你信任的：运行的就是其中的内容，不经过发布的检查。
  · 安装结束时显示的“服务凭据”等同于这台服务器和你 Windows 的控制权，不要外传或截图分享。
  · 防火墙只需要放行安装结束时列出的那个 TCP 端口，其余端口不需要为本项目开放。
  · 构建镜像需要几分钟，期间联网下载系统包、Node.js、Claude Code 和 npm 依赖。
  · 本项目主要由 AI 编写，未经专业安全审计；完整说明见 https://github.com/$REPO#安全须知

NOTICE
    confirm "继续安装？" "Go on with the install?" || exit 0
  fi

  if [[ -z "$HERE" ]]; then
    if [[ -n "$STAGE" ]]; then
      # A program directory unpacked from a release is kept aside; its configuration goes on in the checkout.
      chmod 755 "$STAGE"
      if [[ -f "$TARGET/deploy/manage.sh" ]]; then
        previous="$TARGET.release-$(date +%Y%m%d-%H%M%S)"
        [[ ! -e "$TARGET/.local" ]] || mv -- "$TARGET/.local" "$STAGE/.local"
        mv -- "$TARGET" "$previous"
      elif [[ -d "$TARGET" ]]; then
        rmdir -- "$TARGET"
      fi
      mv -- "$STAGE" "$TARGET"
      STAGE=''
    else
      git_in "$TARGET" checkout -q --detach "$revision" || fail "无法检出获取到的提交，部署保持原样。" \
        "Could not check out the commit fetched; the deployment is as it was."
    fi
    # What `cc-desk-tunnel upgrade` fetches from then on.
    git_in "$TARGET" config cc-desk-tunnel.url "$GIT_URL"
    git_in "$TARGET" config cc-desk-tunnel.ref "$REF"
    [[ -z "$previous" ]] || say "原来的程序目录移到了 ${previous}，确认无误后可以删除。" \
      "The program folder from before is now ${previous}; delete it once all is well."
  fi

  if [[ -f "$CONFIG" ]]; then
    bash "$root/deploy/manage.sh" from-source
    CC_DESK_TUNNEL_UNPACKED=1 bash "$root/deploy/manage.sh" upgrade
  else
    CC_DESK_TUNNEL_SOURCE=1 bash "$root/deploy/manage.sh" "$@"
    if [[ "$1" = init ]]; then
      say "下一步：按需编辑 provider 配置，然后执行 sudo cc-desk-tunnel up（先在本机构建镜像）。" \
        "Next: edit the provider configuration if needed, then run sudo cc-desk-tunnel up (which builds the image here first)."
    fi
  fi
  if [[ -n "$HERE" ]]; then
    say "升级：先更新 $HERE 的源码，再执行 sudo cc-desk-tunnel upgrade，按那里的源码重新构建。" \
      "To upgrade, update the sources in $HERE, then run sudo cc-desk-tunnel upgrade, which builds them again."
  else
    say "升级：sudo cc-desk-tunnel upgrade 获取 $REF 的最新提交，在本机重新构建。" \
      "To upgrade, sudo cc-desk-tunnel upgrade fetches the newest commit of $REF and builds it here."
  fi
  say "客户端要与服务端同一版本（${upcoming}），获取方式见 README 的“安装客户端”。" \
    "The client must be the same version as the service (${upcoming}); see “Install a client” in the README."
  say "本脚本没有修改防火墙、nginx 或 SSH 配置，也没有安装系统软件。" \
    "This script changed no firewall, nginx or SSH configuration and installed no system software."
}
main "$@"
