#!/usr/bin/env bash
# Shared paths for mainnet helper scripts (local WSL only — no SSH).

set -euo pipefail

_MAINNET_LIB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MAINNET_WSL_ROOT="$(cd "${_MAINNET_LIB_DIR}/.." && pwd)"
REPO_ROOT="$(cd "${MAINNET_WSL_ROOT}/../.." && pwd)"
_DEFAULT_API_DIR="${REPO_ROOT}/api"

CONFIG_FILE="${MAINNET_WSL_ROOT}/CONFIG"
if [[ -f "${CONFIG_FILE}" ]]; then
  # shellcheck source=/dev/null
  source "${CONFIG_FILE}"
fi

PRINTRN_API_DIR="${PRINTRN_API_DIR:-${_DEFAULT_API_DIR}}"
PRINTRN_HEALTH_URL="${PRINTRN_HEALTH_URL:-http://127.0.0.1:3001/api/health}"
