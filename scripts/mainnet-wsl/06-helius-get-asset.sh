#!/usr/bin/env bash
# Step 6: Helius DAS getAsset for a compressed NFT (MAINNET).
# Usage:
#   export HELIUS_API_KEY=...   # or set in CONFIG
#   ./06-helius-get-asset.sh ASSET_ID

set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
source "${SCRIPT_DIR}/lib/common.sh"

ASSET_ID="${1:-}"
if [[ -z "${ASSET_ID}" ]]; then
  echo "Usage: $0 ASSET_ID" >&2
  exit 1
fi

: "${HELIUS_API_KEY:?Set HELIUS_API_KEY in the environment, or copy CONFIG.example to CONFIG and set it there}"

URL="https://mainnet.helius-rpc.com/?api-key=${HELIUS_API_KEY}"

echo "== Helius getAsset (mainnet-beta) =="
curl -sS "${URL}" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":"get-asset","method":"getAsset","params":{"id":"'"${ASSET_ID}"'"}}'
echo ""
