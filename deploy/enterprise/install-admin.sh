#!/usr/bin/env bash
set +x
set -euo pipefail
umask 077
# Relative --cert paths are given from where the admin ran the script, not from the repository.
invoked=$PWD
repo=$(cd -- "$(dirname -- "$0")/../.." && pwd -P)
cd "$repo"
fail_install() { printf '%s\n' "$1" >&2; exit 1; }
usage() {
  printf '%s\n' '升级现有后台  sudo ./install-admin.sh [--upgrade] [--local] [--with-workspaces]' \
   '已有安装自动升级。Git 部署默认获取上游提交，--local 使用当前源码。' \
   '--with-workspaces 逐个重建运行中的员工实例，会中断任务。'
  printf '%s\n' 'Linux 安装  sudo bash deploy/enterprise/install-admin.sh [ai.company.com] [--external-db] [--migrate-sqlite] [--acme | --cert fullchain.pem privkey.pem]' \
    '本机演示    bash deploy/enterprise/install-admin.sh --demo' \
    '仅准备清单  bash deploy/enterprise/install-admin.sh --prepare /绝对路径 ai.company.com'
}
ensure_local_node() {
  command -v node >/dev/null && [[ $(node -p 'process.versions.node.split(".")[0]') == 24 ]] || fail_install '本机演示和清单准备需要 Node.js 24。'
  if [[ ! -d node_modules/@electric-sql/pglite || ! -d node_modules/fflate || ! -d node_modules/zod || ! -d node_modules/@cc-tunnel/i18n ]]; then
    npm install --ignore-scripts --no-audit --no-fund --no-save --include-workspace-root --workspace=@cc-tunnel/i18n --workspace=@cc-tunnel/protocol
  fi
}
case "${1:-}" in
  --help|-h) usage; exit 0 ;;
  --demo) ensure_local_node; exec node deploy/enterprise/workspaces.mjs demo deploy/enterprise/workspaces.example.json ;;
  --prepare) [[ $# == 3 && $2 == /* && $2 != / ]] || fail_install '需要私有目录的绝对路径和域名。'
    ensure_local_node; exec node deploy/enterprise/admin-service.mjs prepare "$2" "$3" ;;
esac
original_args=("$@")
local_source=no require_upgrade=no with_workspaces=no
domain='' db_mode='' migrate=no cert='' key='' tls_mode=''
while (($#)); do
  case $1 in
    --upgrade) require_upgrade=yes ;;
    --local) local_source=yes ;;
    --with-workspaces) with_workspaces=yes ;;
    --external-db) db_mode=external ;;
    --migrate-sqlite) migrate=yes ;;
    --acme) [[ -z $tls_mode ]] || fail_install '只能选择一种证书来源。'; tls_mode=acme ;;
    --cert) [[ -z $tls_mode ]] || fail_install '只能选择一种证书来源。'; [[ $# -ge 3 ]] || fail_install '请提供证书链和私钥路径。'; cert=$2; key=$3; tls_mode=manual; shift 2 ;;
    -*) usage; exit 1 ;;
    *) [[ -z $domain ]] || fail_install '请只提供一个域名。'; domain=$1 ;;
  esac
  shift
done
[[ $(uname -s) == Linux && $EUID == 0 && -d /run/systemd/system ]] || fail_install '正式安装需要 Linux、systemd 和 root 权限。可在本机使用 --demo。'
for tool in docker systemctl flock curl realpath; do command -v "$tool" >/dev/null || fail_install "缺少 $tool"; done
unset DOCKER_HOST DOCKER_CONTEXT
export DOCKER_HOST=unix:///var/run/docker.sock
docker info >/dev/null || fail_install '请先启动本机 Docker Engine。'
docker compose up --help | grep -q -- '--wait ' || fail_install '需要支持 up --wait 的 Docker Compose v2。'
app=/opt/cctun-admin
data=/srv/cctun-workspaces
unit=/etc/systemd/system/cctun-admin.service
address=/run/cctun-admin/admin-url
[[ ! -L $app && ! -L $data && ! -L $unit ]] || fail_install '安装路径不能是符号链接。'
if [[ ! -e $app ]]; then install -d -m 700 "$app"; fi
[[ $(stat -c '%u:%a' "$app") == 0:700 ]] || fail_install '请核对 /opt/cctun-admin 的属主和权限。'
source deploy/enterprise/upgrade.sh
unit_dir=$(dirname "$unit")
units=(cctun-admin.service cctun-admin-renew.service cctun-admin-renew.timer)
if [[ -L $app/current && $local_source == no && -e $repo/.git ]]; then
  upgrade_source "${original_args[@]}"
  exit 0
fi
exec 9>"$app/install.lock"
flock -n 9 || fail_install '正在执行另一项安装。'
previous='' upgrade=no
if [[ -L $app/current ]]; then
  previous=$(readlink "$app/current")
  [[ $previous == "$app"/release.* && -x $previous/runtime/bin/node && -f $previous/deploy/enterprise/admin-service.mjs ]] || fail_install '原安装不完整，请检查 current 链接。'
  [[ -f $data/team.json && ! -L $data/team.json ]] || fail_install '没有找到原员工清单，已停止升级。'
  if [[ -f $previous/deploy/enterprise/postgres.mjs && ! -f $data/postgres.json ]]; then fail_install '原 PostgreSQL 配置缺失，请先恢复，避免创建空库。'; fi
  [[ -f $data/postgres.json || -f $data/team.json.console.sqlite ]] || fail_install '未找到原数据库配置，请先恢复。'
  upgrade=yes
  saved_domain=$("$previous/runtime/bin/node" -e 'process.stdout.write(JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")).domain)' "$data/team.json")
  [[ -z $domain || $domain == "$saved_domain" ]] || fail_install '输入域名与现有安装不一致。'
  domain=$saved_domain
  printf '检测到已有安装，正在升级 %s。\n' "$domain"
  if [[ $with_workspaces == yes ]]; then printf '%s\n' '本次将逐个更新运行中的工作空间，会中断任务。'; fi
elif [[ -e $app/current || $require_upgrade == yes || $with_workspaces == yes ]]; then
  fail_install '未找到有效的已安装版本，无法升级。'
fi
for name in "${units[@]}"; do
  [[ ! -L $unit_dir/$name ]] || fail_install '服务文件不能是符号链接。'
  if [[ -e $unit_dir/$name ]] && ! cmp -s "$unit_dir/$name" "deploy/enterprise/$name"; then
    [[ $upgrade == yes ]] && cmp -s "$unit_dir/$name" "$previous/deploy/enterprise/$name" || fail_install "检测到非托管的 ${name}，请先核对。"
  fi
done
if [[ ! -e $unit ]] && curl --noproxy '*' --silent --max-time 2 http://127.0.0.1:17890/entry >/dev/null; then fail_install '本机 17890 端口已被占用。'; fi
if [[ $migrate == yes && ! -f $data/team.json.console.sqlite ]]; then fail_install '未找到旧数据库。'; fi
if [[ $upgrade == no && -f $data/team.json.console.sqlite ]]; then
  [[ $migrate == yes ]] || fail_install '有旧库但缺少原安装，请核对离线备份后使用 --migrate-sqlite。'
  if systemctl is-active --quiet cctun-admin.service; then fail_install '缺少原安装，无法自动回滚。请先停止旧服务。'; fi
fi
if [[ -z $domain ]]; then read -r -p '请输入后台域名（员工可复用此域名和证书）（例如 ai.company.com） ' domain; fi
[[ $domain =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ && ${#domain} -le 218 ]] || fail_install '请填写域名，例如 ai.company.com。'
printf '后台将监听 0.0.0.0:17890，登录地址 https://%s:17890/，请限制防火墙入站来源。\n' "$domain"
if [[ -z $tls_mode ]]; then
  if [[ -f $data/.admin-tls/fullchain.pem ]]; then tls_mode=reuse
  else
    read -r -p '后台 HTTPS 证书 [1] ACME 自动签发（默认） [2] 导入已上传的 PEM 文件 ' choice
    case $choice in
      1|'') tls_mode=acme ;;
      2) tls_mode=manual; read -r -p '完整证书链绝对路径 ' cert; read -r -p '未加密私钥绝对路径 ' key ;;
      *) fail_install '证书选项无效。' ;;
    esac
  fi
fi
if [[ $tls_mode == manual ]]; then
  [[ $cert == /* ]] || cert=$invoked/$cert
  [[ $key == /* ]] || key=$invoked/$key
  [[ -s $cert && -s $key && -f $cert && -f $key ]] || fail_install '证书链或私钥不存在。'
  cert=$(realpath "$cert"); key=$(realpath "$key")
elif [[ $tls_mode == acme ]]; then
  printf '%s\n' '仅签发后台域名，不含员工通配符。请确认 DNS 已解析到本机，TCP 80 空闲且公网可达。'
  read -r -p '请输入证书联系人邮箱 ' email
  [[ $email == ?*@?* ]] || fail_install '联系人邮箱无效。'
  read -r -p '同意 Let’s Encrypt 服务条款 https://letsencrypt.org/repository/ 并申请证书？[y/N] ' consent
  [[ $consent == [yY] ]] || fail_install '已取消签发。'
fi
if [[ -f $data/postgres.json ]]; then
  [[ -z $db_mode ]] || fail_install '已配置数据库。为避免误切换数据源，请检查 postgres.json。'
  db_mode=existing
elif [[ -z $db_mode ]]; then
  read -r -p 'PostgreSQL [1] Docker 自动启动（默认） [2] 外部数据库 ' choice
  case $choice in 1|'') db_mode=docker ;; 2) db_mode=external ;; *) fail_install '数据库选项无效。' ;; esac
fi
if [[ $db_mode == external ]]; then
  read -r -p '数据库主机名或 IP ' pg_host
  read -r -p '数据库端口 [5432] ' pg_port
  read -r -p '已创建的数据库名称 [cctun] ' pg_database
  read -r -p '数据库用户名 ' pg_user
  read -r -p '启用 TLS 并校验证书？[Y/n] ' pg_ssl
  case $pg_ssl in n|N) pg_ssl=no ;; y|Y|'') pg_ssl=yes ;; *) fail_install 'TLS 选项无效。' ;; esac
  IFS= read -rs -p '数据库密码 ' pg_password; printf '\n'
fi
stage=$(mktemp -d "$app/release.XXXXXXXX")
container=''
locked=no interrupted=no publishing=no was_active=no was_enabled=no timer_enabled=no timer_active=no
backup='' tls_backup='' previous_image=''
cleanup_build() {
  local status=$?
  # Ignore further Ctrl-C or TERM: an interrupted rollback leaves neither version running.
  trap - EXIT
  trap '' INT TERM
  set +e
  if [[ $status != 0 && $interrupted == yes ]]; then rollback_admin; fi
  if [[ $locked == yes ]]; then rm -rf -- "$data/team.json.edit-lock"; fi
  if [[ -n $container ]]; then docker rm "$container" >/dev/null || true; fi
  if [[ -n $stage && $(readlink "$app/current" || true) != "$stage" ]]; then rm -rf -- "$stage"; fi
  exit "$status"
}
trap cleanup_build EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
printf '%s\n' '正在构建工作空间镜像并提取配套 Node.js 运行时…'
docker build --file deploy/docker/Dockerfile --tag cc-tunnel:admin-build .
container=$(docker create cc-tunnel:admin-build)
docker cp "$container:/opt/runtime/node" "$stage/runtime"
export PATH="$stage/runtime/bin:$PATH"
[[ $(node -p 'process.versions.node.split(".")[0]') == 24 ]] || fail_install '主机无法运行配套的 Node.js 24，请检查系统环境。'
mkdir -p "$stage"/{apps/{server,cli,desktop},packages/{i18n,protocol},deploy/enterprise}
cp package.json package-lock.json "$stage/"
for workspace in apps/server apps/cli apps/desktop packages/i18n packages/protocol; do cp "$workspace/package.json" "$stage/$workspace/"; done
for workspace in apps/server packages/i18n packages/protocol; do cp -R "$workspace/src" "$stage/$workspace/"; done
cp deploy/enterprise/{admin-service.mjs,admin.mjs,access.mjs,postgres.mjs,setup-db.mjs,backup-db.mjs,upgrade.mjs,cctun-admin.service,cctun-admin-renew.service,cctun-admin-renew.timer,tls.mjs,renew-admin.sh,monitor.mjs,gateway.mjs,channel.mjs,proxy-auth.mjs,runtime.mjs,team.mjs,servers.mjs,admin.html,admin.js,help.js,portal.js,usage.js,console.css,admin.css} "$stage/deploy/enterprise/"
cp -R deploy/enterprise/client-guides "$stage/deploy/enterprise/"
(
  cd "$stage"
  npm ci --include-workspace-root --omit=dev --ignore-scripts --no-fund --no-audit --workspace=@cc-tunnel/i18n --workspace=@cc-tunnel/protocol
  node deploy/enterprise/admin-service.mjs prepare "$data" "$domain"
)
db_tool="$stage/deploy/enterprise/setup-db.mjs"
upgrade_tool="$stage/deploy/enterprise/upgrade.mjs"
if [[ -f .cctun-revision ]]; then cp .cctun-revision "$stage/revision"; else printf 'local\n' > "$stage/revision"; fi
if [[ $tls_mode == reuse ]]; then
  node "$stage/deploy/enterprise/tls.mjs" "$data/.admin-tls" "$domain"
else
  if [[ $tls_mode == acme ]]; then
    install -d -m 700 "$data/.admin-acme"
    docker run --rm -p 80:80 -v "$data/.admin-acme:/etc/letsencrypt" certbot/certbot certonly --standalone --non-interactive --agree-tos --email "$email" --cert-name "$domain" -d "$domain" --keep-until-expiring
    cert="$data/.admin-acme/live/$domain/fullchain.pem"; key="$data/.admin-acme/live/$domain/privkey.pem"
  fi
  install -d -m 700 "$stage/candidate"
  install -m 600 "$cert" "$stage/candidate/fullchain.pem"
  install -m 600 "$key" "$stage/candidate/privkey.pem"
  node "$stage/deploy/enterprise/tls.mjs" "$stage/candidate" "$domain"
  if [[ $tls_mode == acme ]]; then printf '%s\n' "$domain" > "$stage/candidate/acme-domain"; fi
fi
if [[ $db_mode == external ]]; then
  printf '%s\n' "$pg_host" "${pg_port:-5432}" "${pg_database:-cctun}" "$pg_user" "$pg_ssl" "$pg_password" | node "$db_tool" save "$data" external
  unset pg_password
elif [[ $db_mode == docker ]]; then
  if docker container inspect cctun-admin-postgres >/dev/null 2>&1 || docker volume inspect cctun-admin-pgdata >/dev/null 2>&1; then fail_install '已有同名数据库容器或数据卷，请先恢复原 postgres.json。'; fi
  node "$db_tool" save "$data" docker
fi
db_mode=$(node "$db_tool" mode "$data")
if [[ $db_mode == docker ]]; then
  node -e 'const manifest=require(process.argv[1]);if(manifest.employees.some(e=>e.port===15432))throw new Error("员工端口与 PostgreSQL 端口 15432 冲突。")' "$data/team.json"
  if docker container inspect cctun-admin-postgres >/dev/null 2>&1; then
    [[ $(docker inspect --format '{{index .Config.Labels "cctun.role"}}' cctun-admin-postgres) == admin-postgres ]] || fail_install '同名容器不属于本项目。'
    docker start cctun-admin-postgres >/dev/null
  else
    if [[ $upgrade == yes && -f $previous/deploy/enterprise/postgres.mjs ]] && ! docker volume inspect cctun-admin-pgdata >/dev/null 2>&1; then
      fail_install '未找到原 PostgreSQL 数据卷，已停止升级。'
    fi
    node "$db_tool" secret "$data"
    docker run -d --name cctun-admin-postgres --label cctun.role=admin-postgres --restart unless-stopped \
      -p 127.0.0.1:15432:5432 -v cctun-admin-pgdata:/var/lib/postgresql/data \
      -v "$data/.postgres-password:/run/secrets/postgres-password:ro" \
      -e POSTGRES_USER=cctun -e POSTGRES_DB=cctun -e POSTGRES_PASSWORD_FILE=/run/secrets/postgres-password postgres:16-alpine >/dev/null
  fi
  if [[ $(docker port cctun-admin-postgres 5432/tcp) != 127.0.0.1:15432 ]]; then fail_install '请检查 PostgreSQL 容器端口。'; fi
  for attempt in {1..60}; do
    if docker exec cctun-admin-postgres pg_isready -h 127.0.0.1 -U cctun -d cctun >/dev/null 2>&1; then break; fi
    if [[ $attempt == 60 ]]; then fail_install 'PostgreSQL 未就绪，已停止升级。'; fi
    sleep 1
  done
fi
previous_image=$(docker image inspect cc-tunnel:enterprise --format '{{.Id}}' 2>/dev/null || true)
if [[ $upgrade == yes ]]; then
  [[ -n $previous_image ]] || fail_install '无法找到旧工作空间镜像，已停止升级。'
  # Confirm the manifest did not acquire a conflicting port while the build ran.
  backup_admin
  node "$stage/deploy/enterprise/admin-service.mjs" prepare "$data" "$domain"
  node "$db_tool" upgrade "$data"
elif [[ $migrate == yes ]]; then
  node "$db_tool" migrate "$data"
else
  node "$db_tool" check "$data"
fi
publishing=yes
interrupted=yes
install -m 644 deploy/enterprise/cctun-admin.service "$unit"
install -m 644 deploy/enterprise/cctun-admin-renew.{service,timer} "$unit_dir/"
systemctl daemon-reload
systemctl enable cctun-admin.service
docker tag cc-tunnel:admin-build cc-tunnel:enterprise
tls_backup=''
if [[ $tls_mode != reuse ]]; then
  pending=$(mktemp -d "$data/.admin-tls.new.XXXXXXXX")
  cp -a "$stage/candidate/." "$pending/"
  rm -r -- "$stage/candidate"
  if [[ -d $data/.admin-tls ]]; then
    tls_backup="$pending.previous"
    mv "$data/.admin-tls" "$tls_backup"
  fi
  mv "$pending" "$data/.admin-tls"
fi
activate_release "$stage"
# Keep the release directory even on an interrupted switch for investigation.
stage=''
if [[ $with_workspaces == yes ]]; then node "$upgrade_tool" rollout "$data" "$backup"; fi
if systemctl restart cctun-admin.service; then
  for attempt in {1..30}; do
    if admin_healthy; then
      if [[ -f $data/.admin-tls/acme-domain ]]; then systemctl enable --now cctun-admin-renew.timer; else systemctl disable --now cctun-admin-renew.timer; fi
      if [[ $upgrade == yes ]]; then
        printf '升级完成，备份已保留在 %s。请重新登录后台。\n' "$backup"
      fi
      interrupted=no
      printf '%s\n' '新工作空间默认复用后台证书，请按需放行所选的员工 HTTPS 端口。旧工作空间可在「编辑工作空间」切换访问方式。'
      printf '企业后台已启动，监听 0.0.0.0:17890。远程访问 https://%s:17890/\n' "$domain"
      printf '%s\n' '请在私有终端运行 sudo cat /run/cctun-admin/admin-url 读取登录或首次初始化链接。'
      exit 0
    fi
    sleep 1
  done
fi
fail_install '启动检查失败。请查看 journalctl -u cctun-admin.service。'
