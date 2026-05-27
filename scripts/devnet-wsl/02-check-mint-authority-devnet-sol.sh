#!/usr/bin/env bash
# Step 2 (runbook): Print mint authority pubkey and devnet SOL balance (local clone).
# Uses dist/env.js — run "npm run build" in api/ first.
# Devnet balance uses the public devnet RPC (no Helius key required).
# Usage: ./02-check-mint-authority-devnet-sol.sh

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
source "${SCRIPT_DIR}/lib/common.sh"

cd "${PRINTRN_API_DIR}"
if [[ ! -f dist/env.js ]]; then
  echo "Missing dist/env.js. From api/: npm install && npm run build" >&2
  exit 1
fi

echo "== Step 2: Mint authority + devnet SOL =="
AUTHORITY="$(node --input-type=module -e "import { env } from './dist/env.js'; console.log(env.nft.mintAuthority.publicKey.toBase58())")"
echo "MINT_AUTHORITY (from dist/env): ${AUTHORITY}"
node --input-type=module -e "
import { Connection, PublicKey } from '@solana/web3.js';
const rpc = 'https://api.devnet.solana.com';
const c = new Connection(rpc, 'confirmed');
const pk = new PublicKey(process.argv[1]);
const lamports = await c.getBalance(pk);
console.log((lamports / 1e9).toFixed(9), 'SOL on devnet (public RPC)');
" "${AUTHORITY}"

echo ""
echo "If balance is 0, fund that wallet with devnet SOL before create-tree / mints."
