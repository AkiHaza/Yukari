#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
shellcheck_bin=${SHELLCHECK:-shellcheck}
cd -- "$root"
"$shellcheck_bin" -x --shell=sh module/*.sh
