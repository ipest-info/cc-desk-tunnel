#!/usr/bin/env bash
# Exercise the real installer in a disposable Linux container without a Docker socket.
set -euo pipefail
[[ -f /.dockerenv && ${CCTUN_DISPOSABLE_TEST:-} == 1 && ! -e /var/run/docker.sock && ! -e /opt/cctun-admin && ! -e /srv/cctun-workspaces ]] || exit 2
cd /src
app=/opt/cctun-admin
data=/srv/cctun-workspaces
old=$app/release.old
mkdir -p /tmp/fake "$old"/{runtime/bin,deploy/enterprise} "$data/.admin-tls" /run/{systemd/system,cctun-admin} /etc/systemd/system
chmod 700 "$app" "$data"
ln -s "$old" "$app/current"
touch "$old/deploy/enterprise/"{admin-service,postgres}.mjs
printf '%s\n' '{"domain":"ai.example.org"}' > "$data/team.json"
printf 'unchanged\n' > "$data/postgres.json"
touch "$data/.admin-tls/"{fullchain,privkey}.pem
cp deploy/enterprise/cctun-admin.service /etc/systemd/system/
printf 'link\n' > /run/cctun-admin/admin-url
export PATH=/tmp/fake:$PATH
cat >/tmp/fake/mock <<'MOCK'
#!/usr/bin/env bash
set -eu
cmd=${0##*/}
echo "$cmd $*" >> /tmp/trace
case $cmd in
  docker)
    case "$1 ${2:-}" in
      'compose up') echo ' --wait ' ;;
      'image inspect') echo old-image ;;
      'cp '*) mkdir -p "$3/bin" ;;
    esac ;;
  node)
    case "$1" in
      -p) echo 24 ;;
      -e) echo ai.example.org ;;
      *setup-db.mjs) case $2 in mode) echo external ;; backup) [[ $FAULT != backup ]] || exit 1; echo PGDMP > "$4" ;; esac ;;
    esac ;;
  systemctl)
    if [[ $1 == restart && $FAULT == restart ]]; then exit 1; fi
    if [[ $1 == start && $2 == cctun-admin.service ]]; then touch /tmp/recovered; fi ;;
  curl) if [[ $FAULT == health ]]; then exit 1; fi; echo '{"console":true}' ;;
esac
MOCK
chmod +x /tmp/fake/mock
for name in node docker systemctl curl npm sleep; do ln -s mock "/tmp/fake/$name"; done
ln -s /tmp/fake/node "$old/runtime/bin/node"
for fault in backup restart health success; do
  rm -f /tmp/recovered /tmp/trace
  if FAULT=$fault bash ./install-admin.sh --local </dev/null; then
    [[ $fault == success && $(readlink "$app/current") != "$old" ]]
    grep -q 'setup-db.mjs upgrade' /tmp/trace
    grep -q 'curl .*https://ai.example.org:17890/entry' /tmp/trace
    [[ ! -e /tmp/recovered ]]
  else
    [[ $fault != success && $(readlink "$app/current") == "$old" && -e /tmp/recovered ]]
    if [[ $fault != backup ]]; then grep -q 'docker tag old-image cc-tunnel:enterprise' /tmp/trace; fi
  fi
  [[ ! -e $data/team.json.edit-lock && $(cat "$data/postgres.json") == unchanged ]]
  printf 'PASS %s\n' "$fault"
done
[[ $(find "$app/backups" -name complete | wc -l) == 3 ]]
