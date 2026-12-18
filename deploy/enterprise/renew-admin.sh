#!/usr/bin/env bash
set -euo pipefail
umask 077
root=/srv/cctun-workspaces
exec 9>/opt/cctun-admin/install.lock
flock -n 9 || exit 0
[[ -f $root/.admin-tls/acme-domain ]] || exit 0
read -r domain < "$root/.admin-tls/acme-domain"
[[ $domain =~ ^[a-z0-9.-]+$ ]] || exit 1
live="$root/.admin-acme/live/$domain"
docker run --rm -p 80:80 -v "$root/.admin-acme:/etc/letsencrypt" certbot/certbot renew --standalone --non-interactive --cert-name "$domain"
if ! cmp -s "$live/fullchain.pem" "$root/.admin-tls/fullchain.pem" || ! cmp -s "$live/privkey.pem" "$root/.admin-tls/privkey.pem"; then
  cd /opt/cctun-admin/current
  runtime/bin/node deploy/enterprise/tls.mjs "$live" "$domain"
  install -m 600 "$live/fullchain.pem" "$root/.admin-tls/fullchain.pem"
  install -m 600 "$live/privkey.pem" "$root/.admin-tls/privkey.pem"
  systemctl try-restart cctun-admin.service
fi
