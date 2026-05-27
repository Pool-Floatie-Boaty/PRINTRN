#!/usr/bin/env bash
# Step 3 (runbook): Create devnet Bubblegum Merkle tree (spends devnet SOL).
# Runs in your local api/ using npm run create-tree.
# Usage: ./03-create-merkle-tree.sh

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
source "${SCRIPT_DIR}/lib/common.sh"

echo "== Step 3: Create devnet Merkle tree (local: npm run create-tree) =="
echo "API dir: ${PRINTRN_API_DIR}"
echo "Uses MINT_AUTHORITY from ${PRINTRN_API_DIR}/.env"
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
