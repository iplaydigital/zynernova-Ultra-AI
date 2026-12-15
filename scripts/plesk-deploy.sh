#!/usr/bin/env bash
set -Eeuo pipefail

APP_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_ROOT"

is_supported_node() {
  local node_path="$1"
  "$node_path" -e "const [major, minor] = process.versions.node.split('.').map(Number); process.exit(major > 20 || (major === 20 && minor >= 6) ? 0 : 1)" >/dev/null 2>&1
}

node_path="$(command -v node 2>/dev/null || true)"
npm_path="$(command -v npm 2>/dev/null || true)"
if [[ -n "$node_path" && -n "$npm_path" ]] && is_supported_node "$node_path"; then
  : # The Plesk Git hook already has the selected runtime in PATH.
else
  best_version=''
  best_bin=''
  for candidate in /opt/plesk/node/*/bin /opt/alt/node*/bin "$HOME"/.nvm/versions/node/*/bin; do
    [[ -x "$candidate/node" && -x "$candidate/npm" ]] || continue
    is_supported_node "$candidate/node" || continue
    version="$("$candidate/node" -p 'process.versions.node' 2>/dev/null || true)"
    [[ -n "$version" ]] || continue
    if [[ -z "$best_version" || "$(printf '%s\n%s\n' "$best_version" "$version" | sort -V | tail -n 1)" == "$version" ]]; then
      best_version="$version"
      best_bin="$candidate"
    fi
  done
  if [[ -z "$best_bin" ]]; then
    echo 'No Node.js 20.6+ and npm installation was found in PATH or common Plesk runtime locations.' >&2
    echo 'Enable Node.js support and select a supported runtime in Plesk, then retry deployment.' >&2
    exit 1
  fi
  export PATH="$best_bin:$PATH"
fi

node --version
npm --version
npm run plesk:setup
