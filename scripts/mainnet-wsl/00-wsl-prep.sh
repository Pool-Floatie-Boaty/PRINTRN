#!/usr/bin/env bash
# Run once on WSL: CONFIG, chmod, CRLF fix for *.sh (Windows checkout safe).
# Usage: bash 00-wsl-prep.sh   OR   ./00-wsl-prep.sh
_ME="${BASH_SOURCE[0]%$'\r'}"
SCRIPT_DIR="$(cd "$(dirname "$_ME")" && pwd)"
if command -v python3 >/dev/null 2>&1; then
  python3 -c "
import pathlib, sys
root = pathlib.Path(sys.argv[1])
for p in list(root.glob('*.sh')) + list((root / 'lib').glob('*.sh')):
    b = p.read_bytes()
    n = b.replace(b'\r\n', b'\n').replace(b'\r', b'\n')
    if n != b:
        p.write_bytes(n)
" "${SCRIPT_DIR}"
fi
set -euo pipefail
cd "${SCRIPT_DIR}"
if [[ ! -f CONFIG ]]; then
  echo "No CONFIG file — scripts use defaults (<repo>/api, local health URL)."
  echo "Optional: cp CONFIG.example CONFIG to override paths or set HELIUS_API_KEY for step 06."
else
  echo "CONFIG present — overrides will be applied when you run the step scripts."
fi
if [[ -f CONFIG.example ]] && [[ ! -f CONFIG ]]; then
  echo "(Copy CONFIG.example to CONFIG only if you need overrides.)"
fi
chmod +x 00-wsl-prep.sh 01-verify-env.sh 02-check-mint-authority-mainnet-sol.sh \
  03-create-merkle-tree.sh 04-set-merkle-tree-in-env.sh 05-query-last-generation.sh \
  06-helius-get-asset.sh 2>/dev/null || true
echo "Mainnet WSL runbook (LOCAL machine — spends REAL SOL only if you run 03)."
echo ""
echo "PRINTRN mainnet Bubblegum merkle tree (this repo):"
echo "  39KMRcWe9VdcJAXAbYPWLX2fNjxEozqsH6smXsWZVzim"
echo ""
echo "Prereq: api/.env has NFT_NETWORK=mainnet-beta and NFT_MERKLE_TREE set to the address above (or run 04 once)."
echo "Skip 03 unless you intentionally want a NEW tree (costs SOL; old badges stay on old trees)."
echo ""
echo "From repo: cd api && npm ci && npm run build && node sanity check (see below)."
echo "Then from THIS folder:"
echo ""
echo "  ./01-verify-env.sh"
echo "  ./02-check-mint-authority-mainnet-sol.sh"
echo "  ./03-create-merkle-tree.sh    # skip if .env already has the tree above"
echo "  MERKLE_TREE='39KMRcWe9VdcJAXAbYPWLX2fNjxEozqsH6smXsWZVzim' ./04-set-merkle-tree-in-env.sh"
echo "  # start API from api/, mint in browser (Phantom MAINNET), then:"
echo "  ./05-query-last-generation.sh"
echo "  HELIUS_API_KEY='...' ./06-helius-get-asset.sh <ASSET_ID>"
echo ""
echo "Sanity (from api/ after build):"
echo "  node --input-type=module -e \"import { env } from './dist/env.js'; console.log('nftNetwork', env.nft.network);\""
echo ""
echo "Server go-live: still follow DEPLOY.md (nginx + systemd + prod .env)."
echo "Prereq: sqlite3 for 05. Node 20+."
