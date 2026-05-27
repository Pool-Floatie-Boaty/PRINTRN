#!/usr/bin/env bash
# Step 5: Last generations row from local SQLite (uses DB_PATH in api/.env).
# Usage: ./05-query-last-generation.sh

set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
source "${SCRIPT_DIR}/lib/common.sh"

ENV_FILE="${PRINTRN_API_DIR}/.env"
if [[ ! -f "${ENV_FILE}" ]]; then
  echo "Missing ${ENV_FILE}" >&2
  exit 1
fi

DB_REL=$(grep -E '^DB_PATH=' "${ENV_FILE}" | head -1 | tr -d '\r' | sed 's/^DB_PATH=//' | tr -d '"' | tr -d "'" | xargs || true)
if [[ -z "${DB_REL}" ]]; then
  DB_REL="./data/printrn.sqlite"
fi

if [[ "${DB_REL}" == /* ]]; then
  DB="${DB_REL}"
else
  DB="${PRINTRN_API_DIR}/${DB_REL#./}"
fi

echo "== Last generation row (local sqlite) =="
echo "DB: ${DB}"
if [[ ! -f "${DB}" ]]; then
  echo "Database not found yet (no mints / API never wrote data here)." >&2
  exit 1
fi

sqlite3 "${DB}" "SELECT id, wallet, status, pinata_file_id, cid, image_url, badge_metadata_url, asset_id, mint_signature, nft_network FROM generations ORDER BY created_at DESC LIMIT 1;"

echo ""
echo "Expect status=minted and non-empty pinata/cid/urls/asset_id/mint_signature for a successful mint."
