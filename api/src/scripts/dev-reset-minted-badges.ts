/**
 * Dev-only: clear stuck / minted rows so wallets can hit /api/printrn + mint again.
 *
 * Resets rows with status in: minted, pinned, mint_failed_pinned
 * (same wallet gate + stuck finalize sessions).
 *
 * Usage:
 *   npm run dev-reset-minted                    # all matching rows
 *   npm run dev-reset-minted -- <base58_wallet>
 */
import Database from "better-sqlite3";
import path from "node:path";
import { config } from "dotenv";

config({ path: path.resolve(process.cwd(), ".env") });
const dbPath = process.env.DB_PATH ?? "./data/printrn.sqlite";
const db = new Database(path.resolve(process.cwd(), dbPath));

const walletArg = process.argv[2]?.trim();

const list = db
  .prepare(
    `SELECT id, wallet, status, asset_id, mint_number, updated_at
     FROM generations
     WHERE status IN ('minted', 'pinned', 'mint_failed_pinned')
     ORDER BY updated_at DESC`,
  )
  .all() as Array<{
  id: string;
  wallet: string;
  status: string;
  asset_id: string | null;
  mint_number: number | null;
  updated_at: number;
}>;

if (list.length === 0) {
  console.log("[dev-reset] no rows in minted | pinned | mint_failed_pinned.");
  db.close();
  process.exit(0);
}

console.log("[dev-reset] rows to reset:");
for (const row of list) {
  console.log(
    `  id=${row.id} wallet=${row.wallet} status=${row.status} asset_id=${row.asset_id}`,
  );
}

const ts = Date.now();
const info = walletArg
  ? db
      .prepare(
        `UPDATE generations
           SET status = 'failed',
               asset_id = NULL,
               mint_signature = NULL,
               badge_metadata_url = NULL,
               nft_network = NULL,
               error = 'dev-reset-minted-badges: cleared for retest',
               updated_at = @ts
         WHERE status IN ('minted', 'pinned', 'mint_failed_pinned')
           AND wallet = @wallet`,
      )
      .run({ ts, wallet: walletArg })
  : db
      .prepare(
        `UPDATE generations
           SET status = 'failed',
               asset_id = NULL,
               mint_signature = NULL,
               badge_metadata_url = NULL,
               nft_network = NULL,
               error = 'dev-reset-minted-badges: cleared for retest',
               updated_at = @ts
         WHERE status IN ('minted', 'pinned', 'mint_failed_pinned')`,
      )
      .run({ ts });

console.log(
  `[dev-reset] updated ${info.changes} row(s)` +
    (walletArg ? ` for wallet=${walletArg}` : ""),
);
db.close();
