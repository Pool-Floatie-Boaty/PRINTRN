#!/usr/bin/env bash
# Step 1 (runbook): Confirm local api/.env for devnet NFT flow.
# Usage: ./01-verify-env.sh

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
source "${SCRIPT_DIR}/lib/common.sh"

ENV_FILE="${PRINTRN_API_DIR}/.env"
if [[ ! -f "${ENV_FILE}" ]]; then
  echo "Missing ${ENV_FILE}" >&2
  exit 1
fi

echo "== Step 1: Local api/.env (devnet-related keys) =="
echo "--- API dir: ${PRINTRN_API_DIR} ---"
grep -E '^(NFT_NETWORK|NFT_USE_OWN_TREE|NFT_MERKLE_TREE|NFT_COLLECTION_MINT|STORAGE_PROVIDER|PINATA_GROUP_ID|PUBLIC_BASE_URL)=' "${ENV_FILE}" || true

echo ""
echo "Expected for Solana devnet (see DEVNET_NFT_TESTING.md):"
echo '  NFT_NETWORK="devnet"'
echo '  NFT_USE_OWN_TREE="true"'
echo '  NFT_COLLECTION_MINT="NTRNCj6gWodY3oqZQ98T2ipEHEFWQZ6L7e21Nood2c6"'
echo '  STORAGE_PROVIDER="pinata"'
echo '  PINATA_GROUP_ID="a3725c30-087a-4dcf-883a-e55224afdcb1"'
echo '  PUBLIC_BASE_URL="https://printrn.online"   # or your local URL while testing'
echo ""
echo "NFT_MERKLE_TREE must be set after ./03-create-merkle-tree.sh (Step 3)."
