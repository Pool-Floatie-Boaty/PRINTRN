#!/usr/bin/env bash
# Run once on WSL: optional CONFIG, chmod, CRLF fix for *.sh (Windows checkout safe).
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

chmod +x 00-wsl-prep.sh 01-verify-env.sh 02-check-mint-authority-devnet-sol.sh \
  03-create-merkle-tree.sh 04-set-merkle-tree-in-env.sh 05-query-last-generation.sh \
  06-helius-get-asset.sh 2>/dev/null || true
echo "See DEVNET_NFT_TESTING.md → section \"WSL: copy-paste path\" for the full order"
echo "(cd repo, cd api, npm install/build, node sanity check, then this folder)."
echo ""
echo "From THIS folder only, after api/ is built:"
echo ""
echo "  ./01-verify-env.sh"
echo "  ./02-check-mint-authority-devnet-sol.sh"
echo "  ./03-create-merkle-tree.sh"
echo "  MERKLE_TREE='<tree pubkey>' ./04-set-merkle-tree-in-env.sh"
echo "  # start API from api/, mint in browser, then:"
echo "  ./05-query-last-generation.sh"
echo "  HELIUS_API_KEY='...' ./06-helius-get-asset.sh <ASSET_ID>"
echo ""
echo "Optional: cp CONFIG.example CONFIG (Helius for 06, or custom api path)."
echo "Prereq: sqlite3 installed for 05. Node 20+."
