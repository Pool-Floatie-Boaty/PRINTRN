#!/usr/bin/env bash
# Step 3: Create MAINNET Bubblegum Merkle tree (spends REAL SOL).
# Runs npm run create-tree in api/ — uses NFT_NETWORK from api/.env.
# Usage: ./03-create-merkle-tree.sh

set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
source "${SCRIPT_DIR}/lib/common.sh"

ENV_FILE="${PRINTRN_API_DIR}/.env"
NFT_NET=$(grep -E '^NFT_NETWORK=' "${ENV_FILE}" | head -1 | tr -d '\r' | sed 's/^NFT_NETWORK=//' | tr -d '"' | tr -d "'" | xargs || true)

echo "== Step 3: Create MAINNET Merkle tree (npm run create-tree) =="
echo "API dir: ${PRINTRN_API_DIR}"
echo "NFT_NETWORK from .env: ${NFT_NET:-<missing>}"
if [[ "${NFT_NET}" != "mainnet-beta" ]]; then
  echo "Refusing: set NFT_NETWORK=mainnet-beta in api/.env first (or you will create a tree on the wrong cluster)." >&2
  exit 1
fi

echo ""
echo "This spends REAL mainnet SOL from MINT_AUTHORITY (rent + tree config)."
echo "Skip this step if you already have a mainnet tree and will only run 04."
read -r -p "Continue? [y/N] " ans
if [[ "${ans}" != "y" && "${ans}" != "Y" ]]; then
  echo "Aborted."
  exit 0
fi

cd "${PRINTRN_API_DIR}"
npm run create-tree

echo ""
echo "Copy the printed Merkle tree address, then run:"
echo "  MERKLE_TREE='...paste...' ./04-set-merkle-tree-in-env.sh"
