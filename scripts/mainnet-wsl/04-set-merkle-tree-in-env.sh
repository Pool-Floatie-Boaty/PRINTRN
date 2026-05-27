#!/usr/bin/env bash
# Set NFT_MERKLE_TREE in local api/.env (mainnet runbook).
# Usage:
#   MERKLE_TREE='YourTreePubkey...' ./04-set-merkle-tree-in-env.sh
#
# Backs up api/.env before editing.

set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
source "${SCRIPT_DIR}/lib/common.sh"

: "${MERKLE_TREE:?Export MERKLE_TREE with the pubkey printed by create-tree}"

ENV_FILE="${PRINTRN_API_DIR}/.env"
if [[ ! -f "${ENV_FILE}" ]]; then
  echo "Missing ${ENV_FILE}" >&2
  exit 1
fi

echo "== Set NFT_MERKLE_TREE in local .env (mainnet) =="
echo "Tree: ${MERKLE_TREE}"
echo "File: ${ENV_FILE}"

cd "${PRINTRN_API_DIR}"
TS="$(date +%Y%m%d%H%M%S)"
cp -a .env ".env.bak.mainnet-wsl-${TS}"
if grep -q '^NFT_MERKLE_TREE=' .env; then
  sed -i 's|^NFT_MERKLE_TREE=.*|NFT_MERKLE_TREE="'"${MERKLE_TREE}"'"|' .env
else
  printf '\nNFT_MERKLE_TREE="'"${MERKLE_TREE}"'"\n' >> .env
fi
grep '^NFT_MERKLE_TREE=' .env

echo ""
echo "Restart your API so it reloads .env (e.g. from api/: npm run dev or npm start)."
echo "== Health (${PRINTRN_HEALTH_URL}) =="
if curl -fsS "${PRINTRN_HEALTH_URL}" 2>/dev/null | head -c 500; then
  echo ""
else
  echo "(curl failed — API may not be running; that is OK if you have not started it yet.)"
fi
