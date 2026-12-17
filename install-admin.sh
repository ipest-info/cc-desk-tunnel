#!/usr/bin/env bash
set -euo pipefail
exec bash "$(cd -- "$(dirname -- "$0")" && pwd -P)/deploy/enterprise/install-admin.sh" "$@"
