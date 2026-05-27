#!/usr/bin/env bash
# Step 1: Confirm local api/.env is wired for mainnet NFT + token context.
# Usage: ./01-verify-env.sh

set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
source "${SCRIPT_DIR}/lib/common.sh"

ENV_FILE="${PRINTRN_API_DIR}/.env"
if [[ ! -f "${ENV_FILE}" ]]; then
  echo "Missing ${ENV_FILE}" >&2
  exit 1
fi

echo "== Step 1: Local api/.env (mainnet-related keys) =="
echo "--- API dir: ${PRINTRN_API_DIR} ---"
grep -E '^(NFT_NETWORK|NFT_USE_OWN_TREE|NFT_MERKLE_TREE|NFT_COLLECTION_MINT|PRINTRN_NETWORK|DB_PATH|STORAGE_PROVIDER|PINATA_GROUP_ID|PUBLIC_BASE_URL)=' "${ENV_FILE}" || true

echo ""
echo "Expected for Solana MAINNET badge minting:"
echo '  NFT_NETWORK="mainnet-beta"'
echo '  NFT_USE_OWN_TREE="true"'
echo '  PRINTRN_NETWORK="mainnet-beta"'
echo '  DB_PATH → dedicated prod file (e.g. ./data/printrn-mainnet.sqlite) so devnet rows never mix'
echo '  STORAGE_PROVIDER / PINATA_* as on prod'
echo '  PUBLIC_BASE_URL → real https origin for metadata (or http://127.0.0.1:3001 for local only)'
echo ""
echo "NFT_MERKLE_TREE: use 39KMRcWe9VdcJAXAbYPWLX2fNjxEozqsH6smXsWZVzim (this repo) unless you rotated trees."
echo "NFT_COLLECTION_MINT: optional; leave unset until you have a real mainnet collection mint."

NFT_NET=$(grep -E '^NFT_NETWORK=' "${ENV_FILE}" | head -1 | tr -d '\r' | sed 's/^NFT_NETWORK=//' | tr -d '"' | tr -d "'" | xargs || true)
if [[ "${NFT_NET}" != "mainnet-beta" ]]; then
  echo "" >&2
  echo "WARNING: NFT_NETWORK is not mainnet-beta (got: '${NFT_NET:-empty}')." >&2
  echo "Fix api/.env before running 02–04 or you will hit the wrong cluster." >&2
fi
