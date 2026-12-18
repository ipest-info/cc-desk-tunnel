#!/usr/bin/env bash
set -eu
here=$(cd "$(dirname "$0")" && pwd)
bundled=''
if [[ -f $here/../../cctun.mjs ]]; then bundled="$here/../../node"; fi
for runtime in "$bundled" "${XDG_DATA_HOME:-$HOME/.local/share}/cctun/node" \
  '/Applications/CC Tunnel.app/Contents/Resources/cctun/node' \
  "$HOME/Applications/CC Tunnel.app/Contents/Resources/cctun/node" "$(command -v node || true)"; do
  if [[ -x $runtime ]] && "$runtime" -e 'process.exit(+process.versions.node.split(".")[0] >= 24 ? 0 : 1)'; then
    exec "$runtime" "$here/../shared/roxy-api-runner.mjs"
  fi
done
echo '未找到运行环境，请安装配套 cctun 或 Node.js 24。' >&2
exit 1
