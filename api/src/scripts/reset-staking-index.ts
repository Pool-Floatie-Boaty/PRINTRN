// Wipes the staking indexer's cursors and per-wallet stake totals so the
// next backfill run starts from a clean slate. Does NOT touch generations,
// holdings cache, or anything unrelated to staking.

import { getDb } from "../db.js";

const db = getDb();

const stakedBefore = (
  db.prepare("SELECT COUNT(*) AS n FROM staked_balances").get() as
    | { n: number }
    | undefined
)?.n ?? 0;
const stateBefore = (
  db.prepare("SELECT COUNT(*) AS n FROM indexer_state").get() as
    | { n: number }
    | undefined
)?.n ?? 0;

db.exec(`
  DELETE FROM staked_balances;
  DELETE FROM indexer_state WHERE key LIKE 'staking_indexer:%';
`);

console.log(
  `[reset-staking-index] cleared staked_balances (${stakedBefore} rows) ` +
    `and indexer_state keys (${stateBefore} rows scanned). ` +
    `Run \`npm run backfill-staking\` next.`,
);
