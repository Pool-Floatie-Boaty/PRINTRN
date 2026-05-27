// Standalone one-off backfill driver for the staking indexer. Runs in the
// same process model as the API (same env, same SQLite file) and just calls
// processOnce in a loop until BACKFILL_DONE flips to true. Intended to be
// run locally on a fat connection, then ship the resulting SQLite file up
// to the server so its indexer only has to fill the small gap forward.
//
//   npm run backfill-staking
//
// Override DB_PATH/LOOKBACK/etc via env if you want a different file or
// window. Press Ctrl+C to stop; whatever was written to the DB is durable.

import { env } from "../env.js";
import { indexerStatus, processOnce } from "../stakingIndexer.js";
import { getDb } from "../db.js";

function fmtSig(sig: string | null): string {
  if (!sig) return "(none)";
  return sig.length > 16 ? `${sig.slice(0, 8)}…${sig.slice(-8)}` : sig;
}

function fmtAgo(ts: number | null): string {
  if (!ts) return "(never)";
  const sec = Math.floor((Date.now() - ts) / 1000);
  if (sec < 60) return `${sec}s ago`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  return `${Math.floor(sec / 3600)}h ago`;
}

function countIndexedWallets(): number {
  const db = getDb();
  const row = db
    .prepare(`SELECT COUNT(*) AS n FROM staked_balances WHERE staked_ui > 0`)
    .get() as { n: number } | undefined;
  return row?.n ?? 0;
}

async function main(): Promise<void> {
  console.log(
    "[backfill-staking] starting; vault=" +
      env.printrn.stakingVaultTokenAccount.toBase58() +
      " lookbackDays=" +
      env.stakingIndexer.lookbackDays,
  );
  console.log("[backfill-staking] DB: " + env.dbPath);

  let tick = 0;
  // Tight per-tick sleep so we burn through the window quickly. The indexer
  // itself already paces RPC with STAKING_INDEXER_PAGE_DELAY_MS.
  const tickGapMs = 1000;

  // Guard against runaway loops on a misconfigured env. 14 days @ ~50 stake
  // txs/day for an active vault is well under 5000, but cap at 2 hours of
  // wall time just in case.
  const startedAt = Date.now();
  const hardTimeoutMs = 2 * 60 * 60 * 1000;

  while (true) {
    tick++;
    const before = indexerStatus();
    if (before.backfillDone) {
      console.log(
        `[backfill-staking] backfillDone=true already; ` +
          `cursorNewest=${fmtSig(before.cursorNewest)} ` +
          `cursorOldest=${fmtSig(before.cursorOldest)} ` +
          `lastRun=${fmtAgo(before.lastRun)} ` +
          `indexedWallets=${countIndexedWallets()}`,
      );
      break;
    }

    const tStart = Date.now();
    const result = await processOnce();
    const elapsed = Date.now() - tStart;

    const after = indexerStatus();
    console.log(
      `[backfill-staking] tick=${tick} ` +
        `fwd=${result.forwardProcessed} ` +
        `back=${result.backfillProcessed} ` +
        `done=${after.backfillDone} ` +
        `elapsed=${elapsed}ms ` +
        `cursorOldest=${fmtSig(after.cursorOldest)} ` +
        `cursorNewest=${fmtSig(after.cursorNewest)} ` +
        `indexedWallets=${countIndexedWallets()}`,
    );

    if (after.backfillDone) break;

    if (
      result.forwardProcessed === 0 &&
      result.backfillProcessed === 0 &&
      before.cursorOldest === after.cursorOldest
    ) {
      console.warn(
        "[backfill-staking] no progress made this tick; bailing to avoid spinning",
      );
      process.exitCode = 2;
      return;
    }

    if (Date.now() - startedAt > hardTimeoutMs) {
      console.warn(
        "[backfill-staking] hit 2h wall-time cap; stopping. Re-run to resume.",
      );
      process.exitCode = 3;
      return;
    }

    await new Promise((r) => setTimeout(r, tickGapMs));
  }

  console.log("[backfill-staking] complete.");
}

main().catch((err) => {
  console.error("[backfill-staking] fatal:", err);
  process.exit(1);
});
