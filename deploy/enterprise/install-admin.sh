#!/usr/bin/env bash
set -euo pipefail
umask 077
repo=$(cd -- "$(dirname -- "$0")/../.." && pwd -P)
cd "$repo"
fail_install() { printf '%s\n' "$1" >&2; exit 1; }
usage() {
  printf '%s\n' 'Linux 安装  sudo bash deploy/enterprise/install-admin.sh ai.company.com' \
    '本机演示    bash deploy/enterprise/install-admin.sh --demo' \
    '仅准备清单  bash deploy/enterprise/install-admin.sh --prepare /绝对路径 ai.company.com'
}
ensure_local_node() {
  command -v node >/dev/null && [[ $(node -p 'process.versions.node.split(".")[0]') == 24 ]] || fail_install '本机演示和清单准备需要 Node.js 24。'
  if [[ ! -d node_modules/zod || ! -d node_modules/@cc-desk-tunnel/i18n ]]; then
    npm install --ignore-scripts --no-audit --no-fund --no-save --workspace=@cc-desk-tunnel/i18n --workspace=@cc-desk-tunnel/protocol
  fi
}
case "${1:-}" in
  --help|-h) usage; exit 0 ;;
  --demo) ensure_local_node; exec node deploy/enterprise/workspaces.mjs demo deploy/enterprise/workspaces.example.json ;;
  --prepare) [[ $# == 3 && $2 == /* && $2 != / ]] || fail_install '需要私有目录的绝对路径和域名。'
    ensure_local_node; exec node deploy/enterprise/admin-service.mjs prepare "$2" "$3" ;;
  '') usage; exit 1 ;;
esac
[[ $# == 1 && $1 =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ && ${#1} -le 218 ]] || fail_install '请填写员工域名后缀，例如 ai.company.com。'
[[ $(uname -s) == Linux && $EUID == 0 && -d /run/systemd/system ]] || fail_install '正式安装需要 Linux、systemd 和 root 权限。可在本机使用 --demo。'
for tool in docker systemctl flock curl; do command -v "$tool" >/dev/null || fail_install "缺少 $tool"; done
unset DOCKER_HOST DOCKER_CONTEXT
export DOCKER_HOST=unix:///var/run/docker.sock
docker info >/dev/null || fail_install '请先启动本机 Docker Engine。'
docker compose up --help | grep -q -- '--wait ' || fail_install '需要支持 up --wait 的 Docker Compose v2。'
app=/opt/ccdt-admin
data=/srv/ccdt-workspaces
unit=/etc/systemd/system/ccdt-admin.service
address=/run/ccdt-admin/admin-url
[[ ! -L $app && ! -L $data && ! -L $unit ]] || fail_install '安装路径不能是符号链接。'
if [[ ! -e $app ]]; then install -d -m 700 "$app"; fi
[[ $(stat -c '%u:%a' "$app") == 0:700 ]] || fail_install '请核对 /opt/ccdt-admin 的属主和权限。'
exec 9>"$app/install.lock"
flock -n 9 || fail_install '正在执行另一项安装。'
if [[ -e $unit ]] && ! cmp -s "$unit" deploy/enterprise/ccdt-admin.service; then fail_install '已有不同的同名服务文件，已停止安装。'; fi
if [[ -e $app/current && ! -L $app/current ]]; then fail_install '安装目录下已有其他程序。'; fi
if [[ ! -e $unit ]] && curl --noproxy '*' --silent --max-time 2 http://127.0.0.1:17890/entry >/dev/null; then fail_install '本机 17890 端口已被占用。'; fi
stage=$(mktemp -d "$app/release.XXXXXXXX")
container=''
cleanup_build() {
  if [[ -n $container ]]; then docker rm "$container" >/dev/null || true; fi
  if [[ -n $stage ]]; then rm -rf -- "$stage"; fi
}
trap cleanup_build EXIT
printf '%s\n' '正在构建工作空间镜像并提取配套 Node.js 运行时…'
docker build --file deploy/docker/Dockerfile --tag cc-desk-tunnel:admin-build .
container=$(docker create cc-desk-tunnel:admin-build)
docker cp "$container:/opt/runtime/node" "$stage/runtime"
export PATH="$stage/runtime/bin:$PATH"
[[ $(node -p 'process.versions.node.split(".")[0]') == 24 ]] || fail_install '主机无法运行配套的 Node.js 24，请检查系统环境。'
mkdir -p "$stage"/{apps/{server,cli,desktop},packages/{i18n,protocol},deploy/enterprise}
cp package.json package-lock.json "$stage/"
for workspace in apps/server apps/cli apps/desktop packages/i18n packages/protocol; do cp "$workspace/package.json" "$stage/$workspace/"; done
for workspace in apps/server packages/i18n packages/protocol; do cp -R "$workspace/src" "$stage/$workspace/"; done
cp deploy/enterprise/{admin-service.mjs,admin.mjs,access.mjs,monitor.mjs,runtime.mjs,team.mjs,admin.html,admin.js,network-panel.js,usage.js,console.css,admin.css} "$stage/deploy/enterprise/"
(
  cd "$stage"
  npm ci --omit=dev --ignore-scripts --no-fund --no-audit --workspace=@cc-desk-tunnel/i18n --workspace=@cc-desk-tunnel/protocol
  node deploy/enterprise/admin-service.mjs prepare "$data" "$1"
)
previous=$(readlink "$app/current" || true)
previous_image=$(docker image inspect cc-desk-tunnel:enterprise --format '{{.Id}}' 2>/dev/null || true)
activate_release() {
  ln -s "$1" "$app/.current.$$"
  mv -Tf "$app/.current.$$" "$app/current"
}
install -m 644 deploy/enterprise/ccdt-admin.service "$unit"
systemctl daemon-reload
systemctl enable ccdt-admin.service
docker tag cc-desk-tunnel:admin-build cc-desk-tunnel:enterprise
activate_release "$stage"
stage=''
if systemctl restart ccdt-admin.service; then
  for attempt in {1..30}; do
    if [[ -s $address ]] && systemctl is-active --quiet ccdt-admin.service && curl --noproxy '*' -fsS --max-time 2 http://127.0.0.1:17890/entry | grep -q '"console":true'; then
      printf '%s\n' '企业后台已启动，监听 127.0.0.1:17890。' '请在私有终端运行 sudo cat /run/ccdt-admin/admin-url 读取登录或首次初始化链接。' '从电脑访问时，先运行 ssh -N -L 17890:127.0.0.1:17890 用户名@服务器地址'
      exit 0
    fi
    sleep 1
  done
fi
systemctl stop ccdt-admin.service || true
if [[ -n $previous_image ]]; then docker tag "$previous_image" cc-desk-tunnel:enterprise; fi
if [[ -n $previous ]]; then activate_release "$previous"; systemctl start ccdt-admin.service; else systemctl disable ccdt-admin.service; fi
fail_install '启动检查失败。请查看 journalctl -u ccdt-admin.service，员工清单和账号数据库已保留。'
