import {
  Connection,
  PublicKey,
  type ParsedTransactionWithMeta,
} from "@solana/web3.js";
import { env, rpcUrl } from "./env.js";
import {
  applyStakeDelta,
  getIndexerState,
  setIndexerState,
} from "./db.js";

// Indexer state keys.
const CURSOR_NEWEST = "staking_indexer:cursor_newest";
const CURSOR_OLDEST = "staking_indexer:cursor_oldest";
const BACKFILL_DONE = "staking_indexer:backfill_done";
const LAST_RUN = "staking_indexer:last_run";

const conn = new Connection(rpcUrl(env.printrn.network), {
  commitment: "confirmed",
});

let running = false;
let stopRequested = false;
let loopHandle: NodeJS.Timeout | null = null;

export function startStakingIndexer(): void {
  if (!env.stakingIndexer.enabled) {
    console.log("[staking-indexer] disabled via STAKING_INDEXER_ENABLED=false");
    return;
  }
  if (loopHandle) return;
  const intervalHrs = (env.stakingIndexer.liveIntervalMs / 3_600_000).toFixed(2);
  console.log(
    `[staking-indexer] starting; mode=forward-only (catch-up newest -> last cursor) ` +
      `interval=${intervalHrs}h page=${env.stakingIndexer.sigPageSize} ` +
      `vault=${env.printrn.stakingVaultTokenAccount.toBase58()}`,
  );
  console.log(
    `[staking-indexer] note: lookbackDays=${env.stakingIndexer.lookbackDays} is ONLY used by ` +
      `\`npm run backfill-staking\`; the server tick never re-walks history.`,
  );
  // Delay the first tick so frequent dev-server restarts (nodemon) don't
  // spam Helius. On the production server this just means the very first
  // catch-up happens one interval after boot, which is fine.
  loopHandle = setTimeout(() => {
    void tick();
  }, nextIntervalMs());
}

export function stopStakingIndexer(): void {
  stopRequested = true;
  if (loopHandle) {
    clearTimeout(loopHandle);
    loopHandle = null;
  }
}

async function tick(): Promise<void> {
  loopHandle = null;
  if (stopRequested) return;
  try {
    // Server tick is a short catch-up sweep: start at newest vault txs and
    // walk backward only until the last processed cursor. The historical
    // 14-day backfill runs only via `npm run backfill-staking` locally.
    await processForwardOnce();
  } catch (err) {
    console.warn("[staking-indexer] tick failed:", err);
  }
  if (stopRequested) return;
  loopHandle = setTimeout(() => {
    void tick();
  }, nextIntervalMs());
}

// Forward + backward sweep. Use this only in the local backfill script.
export async function processOnce(): Promise<{
  forwardProcessed: number;
  backfillProcessed: number;
  backfillDone: boolean;
}> {
  if (running) {
    return { forwardProcessed: 0, backfillProcessed: 0, backfillDone: false };
  }
  running = true;
  const startedAt = Date.now();
  try {
    const forward = await forwardSweep();
    const backfill = await backfillSweep();
    setIndexerState(LAST_RUN, String(Date.now()));
    console.log(
      `[staking-indexer] tick fwd=${forward.processed} ` +
        `back=${backfill.processed} done=${backfill.done} ` +
        `elapsed=${Date.now() - startedAt}ms`,
    );
    return {
      forwardProcessed: forward.processed,
      backfillProcessed: backfill.processed,
      backfillDone: backfill.done,
    };
  } finally {
    running = false;
  }
}

// Catch-up sweep only. The server uses this — it picks up new stakes/unstakes
// since the last cursor by walking backward from newest txs until that cursor,
// then stops. It never performs the historical 14-day backfill.
export async function processForwardOnce(): Promise<{
  forwardProcessed: number;
}> {
  if (running) return { forwardProcessed: 0 };
  running = true;
  const startedAt = Date.now();
  try {
    const forward = await forwardSweep();
    setIndexerState(LAST_RUN, String(Date.now()));
    console.log(
      `[staking-indexer] fwd-tick processed=${forward.processed} ` +
        `elapsed=${Date.now() - startedAt}ms`,
    );
    return { forwardProcessed: forward.processed };
  } finally {
    running = false;
  }
}

// Walk vault sigs from now backward, stopping at the last newest we processed.
// This is the server-safe catch-up path: it only covers the gap since the
// prior cursor (hours at most in production), not the whole 14-day window.
async function forwardSweep(): Promise<{ processed: number }> {
  const vault = env.printrn.stakingVaultTokenAccount;
  const until = getIndexerState(CURSOR_NEWEST) ?? undefined;
  const cap = perRunCap();
  const collected: string[] = [];
  let before: string | undefined = undefined;
  let newest: string | null = null;

  try {
    while (collected.length < cap) {
      const limit = Math.min(
        env.stakingIndexer.sigPageSize,
        cap - collected.length,
      );
      const page = await getSignaturesWithBackoff(vault, {
        before,
        until,
        limit,
      });
      if (page.length === 0) break;
      if (!newest) newest = page[0]?.signature ?? null;
      for (const sig of page) collected.push(sig.signature);
      if (page.length < limit) break;
      before = page[page.length - 1]?.signature;
      await sleep(env.stakingIndexer.pageDelayMs);
    }

    if (collected.length === 0) return { processed: 0 };

    collected.reverse(); // oldest-first
    const processed = await applyChunked(collected);

    if (newest) {
      setIndexerState(CURSOR_NEWEST, newest);
      // Seed the oldest cursor on first ever run.
      if (!getIndexerState(CURSOR_OLDEST)) {
        const oldest = collected[0];
        if (oldest) setIndexerState(CURSOR_OLDEST, oldest);
      }
    }
    return { processed };
  } catch (err) {
    if (err instanceof RateLimitGiveUp) {
      console.warn(
        "[staking-indexer] forward sweep bailed due to persistent rate limit; " +
          "cursor NOT advanced. " + err.message,
      );
      return { processed: 0 };
    }
    throw err;
  }
}

// Walk vault sigs older than CURSOR_OLDEST. Each tick advances backward up
// to perRunCap() signatures so we eventually cover all history without
// blocking the loop.
async function backfillSweep(): Promise<{ processed: number; done: boolean }> {
  if (getIndexerState(BACKFILL_DONE) === "1") {
    return { processed: 0, done: true };
  }
  const vault = env.printrn.stakingVaultTokenAccount;
  let oldest = getIndexerState(CURSOR_OLDEST);
  if (!oldest) {
    // forwardSweep seeds CURSOR_OLDEST on its first run; if it hasn't, the
    // vault has no history yet for us to backfill.
    return { processed: 0, done: false };
  }

  const cap = perRunCap();
  const collected: string[] = [];
  let before: string | undefined = oldest;
  let done = false;
  let newOldest = oldest;
  const oldestAllowedBlockTime = Math.floor(
    Date.now() / 1000 - env.stakingIndexer.lookbackDays * 24 * 60 * 60,
  );

  try {
    while (collected.length < cap) {
      const limit = Math.min(
        env.stakingIndexer.sigPageSize,
        cap - collected.length,
      );
      const page = await getSignaturesWithBackoff(vault, { before, limit });
      if (page.length === 0) {
        done = true;
        break;
      }
      for (const sig of page) {
        if ((sig.blockTime ?? 0) < oldestAllowedBlockTime) {
          done = true;
          break;
        }
        collected.push(sig.signature);
        newOldest = sig.signature;
      }
      if (done) break;
      if (page.length < limit) {
        done = true;
        break;
      }
      before = page[page.length - 1]?.signature;
      await sleep(env.stakingIndexer.pageDelayMs);
    }

    if (collected.length === 0) {
      if (done) setIndexerState(BACKFILL_DONE, "1");
      return { processed: 0, done };
    }

    collected.reverse(); // apply oldest-first (chronological)
    const processed = await applyChunked(collected);

    if (newOldest && newOldest !== oldest) {
      setIndexerState(CURSOR_OLDEST, newOldest);
    }
    if (done) setIndexerState(BACKFILL_DONE, "1");
    return { processed, done };
  } catch (err) {
    if (err instanceof RateLimitGiveUp) {
      console.warn(
        "[staking-indexer] backfill sweep bailed due to persistent rate limit; " +
          "cursor NOT advanced. " + err.message,
      );
      return { processed: 0, done: false };
    }
    throw err;
  }
}

// Throws RateLimitGiveUp after MAX retries so the caller can bail the whole
// tick (rather than silently skip the chunk and orphan those signatures).
class RateLimitGiveUp extends Error {}

function isRateLimitError(err: unknown): boolean {
  const raw = String((err as { message?: unknown })?.message ?? err ?? "");
  return /413|429|payload too large|too many requests|rate limit|-32413|-32429/i.test(
    raw,
  );
}

// Free Helius plans reject JSON-RPC batching with -32403, so this calls the
// singular getParsedTransaction one sig at a time with its own backoff for
// real rate limits.
async function fetchParsedTxWithBackoff(
  sig: string,
): Promise<ParsedTransactionWithMeta | null> {
  const maxAttempts = 6;
  let attempt = 0;
  let lastErr: unknown = null;
  while (attempt < maxAttempts) {
    try {
      return await conn.getParsedTransaction(sig, {
        maxSupportedTransactionVersion: 0,
      });
    } catch (err) {
      lastErr = err;
      if (!isRateLimitError(err)) throw err;
      attempt++;
      const wait = Math.min(
        30_000,
        env.stakingIndexer.pageDelayMs * 2 ** attempt,
      );
      console.warn(
        `[staking-indexer] rate limited on getParsedTransaction ` +
          `(attempt ${attempt}/${maxAttempts}); sleeping ${wait}ms`,
      );
      await sleep(wait);
    }
  }
  throw new RateLimitGiveUp(
    `getParsedTransaction: gave up after ${maxAttempts} attempts: ${
      (lastErr as Error | undefined)?.message ?? "unknown"
    }`,
  );
}

async function getSignaturesWithBackoff(
  address: PublicKey,
  opts: { before?: string; until?: string; limit: number },
): Promise<Awaited<ReturnType<typeof conn.getSignaturesForAddress>>> {
  const maxAttempts = 6;
  let attempt = 0;
  let lastErr: unknown = null;
  while (attempt < maxAttempts) {
    try {
      return await conn.getSignaturesForAddress(address, opts);
    } catch (err) {
      lastErr = err;
      if (!isRateLimitError(err)) throw err;
      attempt++;
      const wait = Math.min(
        30_000,
        env.stakingIndexer.pageDelayMs * 2 ** attempt,
      );
      console.warn(
        `[staking-indexer] rate limited on getSignaturesForAddress ` +
          `(attempt ${attempt}/${maxAttempts}); sleeping ${wait}ms`,
      );
      await sleep(wait);
    }
  }
  throw new RateLimitGiveUp(
    `getSignaturesForAddress: gave up after ${maxAttempts} attempts: ${
      (lastErr as Error | undefined)?.message ?? "unknown"
    }`,
  );
}

async function applyChunked(sigs: string[]): Promise<number> {
  let processed = 0;
  let credited = 0;
  for (let i = 0; i < sigs.length; i++) {
    const tx = await fetchParsedTxWithBackoff(sigs[i]!);
    if (tx && !tx.meta?.err) {
      const c = applyTx(tx);
      processed++;
      credited += c;
    }
    if ((i + 1) % 25 === 0) {
      console.log(
        `[staking-indexer] progress ${i + 1}/${sigs.length} ` +
          `processed=${processed} credited=${credited}`,
      );
    }
    await sleep(env.stakingIndexer.pageDelayMs);
  }
  if (processed > 0 || sigs.length > 0) {
    console.log(
      `[staking-indexer] applyChunked total=${sigs.length} processed=${processed} credited=${credited}`,
    );
  }
  return processed;
}

function applyTx(tx: ParsedTransactionWithMeta): number {
  const mintB58 = env.printrn.mint.toBase58();
  const vaultOwnerB58 = env.printrn.stakingVaultOwner.toBase58();
  const pre = tx.meta?.preTokenBalances ?? [];
  const post = tx.meta?.postTokenBalances ?? [];
  if (!pre.length && !post.length) return 0;

  // Sum PRINTRN deltas per token-account owner. Vault token account is owned
  // by the staking PDA; user ATAs are owned by user wallets. Keying on owner
  // (not accountIndex) collapses multiple ATAs of the same wallet correctly.
  const perOwner = new Map<string, number>();
  for (const b of pre) {
    if (b.mint !== mintB58) continue;
    const owner = b.owner ?? "";
    if (!owner) continue;
    perOwner.set(
      owner,
      (perOwner.get(owner) ?? 0) -
        Number(b.uiTokenAmount.uiAmountString ?? 0),
    );
  }
  for (const b of post) {
    if (b.mint !== mintB58) continue;
    const owner = b.owner ?? "";
    if (!owner) continue;
    perOwner.set(
      owner,
      (perOwner.get(owner) ?? 0) +
        Number(b.uiTokenAmount.uiAmountString ?? 0),
    );
  }

  const vaultDelta = perOwner.get(vaultOwnerB58) ?? 0;
  if (Math.abs(vaultDelta) < 1e-9) return 0;

  // Candidate wallets moved opposite to the vault. Positive vaultDelta means
  // a stake (vault grew); negative means an unstake.
  const stakeSign = vaultDelta > 0 ? 1 : -1;
  const candidates: Array<{ wallet: string; abs: number }> = [];
  for (const [owner, delta] of perOwner.entries()) {
    if (owner === vaultOwnerB58) continue;
    if (stakeSign === 1 && delta < -1e-9) {
      candidates.push({ wallet: owner, abs: -delta });
    } else if (stakeSign === -1 && delta > 1e-9) {
      candidates.push({ wallet: owner, abs: delta });
    }
  }
  if (candidates.length === 0) return 0;

  // Distribute the vault movement proportionally across opposite-direction
  // wallets so multi-staker txs (rare) credit each correctly; matchable is
  // capped to the smaller of (vault, total opposite) so fee/wrap drift on
  // the user side is not attributed as stake.
  const oppositeTotal = candidates.reduce((s, c) => s + c.abs, 0);
  const matchable = Math.min(oppositeTotal, Math.abs(vaultDelta));
  if (matchable < 1e-9) return 0;

  const decimals = pickDecimals(pre, post, mintB58) ?? 9;
  const scale = 10 ** decimals;

  let credited = 0;
  for (const c of candidates) {
    const share = c.abs / oppositeTotal;
    const ui = matchable * share * stakeSign;
    if (Math.abs(ui) < 1e-9) continue;
    const raw = BigInt(Math.round(ui * scale));
    applyStakeDelta({ wallet: c.wallet, uiDelta: ui, rawDelta: raw });
    credited++;
  }
  return credited;
}

function pickDecimals(
  pre: Array<{ mint?: string; uiTokenAmount?: { decimals?: number } }>,
  post: Array<{ mint?: string; uiTokenAmount?: { decimals?: number } }>,
  mintB58: string,
): number | null {
  for (const arr of [pre, post]) {
    for (const b of arr) {
      if (
        b?.mint === mintB58 &&
        typeof b.uiTokenAmount?.decimals === "number"
      ) {
        return b.uiTokenAmount.decimals;
      }
    }
  }
  return null;
}

function perRunCap(): number {
  // Backfill only needs a short recent window for badge eligibility. Cap each
  // tick so it finishes well inside the configured interval while still
  // catching up quickly through that bounded window.
  const intervalSeconds = env.stakingIndexer.intervalMs / 1000;
  const cappedBySigs = Math.max(200, Math.floor(intervalSeconds * 3));
  return Math.min(cappedBySigs, 5000);
}

function nextIntervalMs(): number {
  // Server catch-up runs on this cadence. Wallet connection also triggers
  // processForwardOnce() on demand via /api/gate-status.
  return env.stakingIndexer.liveIntervalMs;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function indexerStatus(): {
  enabled: boolean;
  cursorNewest: string | null;
  cursorOldest: string | null;
  backfillDone: boolean;
  lastRun: number | null;
  nextIntervalMs: number;
} {
  const last = getIndexerState(LAST_RUN);
  return {
    enabled: env.stakingIndexer.enabled,
    cursorNewest: getIndexerState(CURSOR_NEWEST),
    cursorOldest: getIndexerState(CURSOR_OLDEST),
    backfillDone: getIndexerState(BACKFILL_DONE) === "1",
    lastRun: last ? Number(last) : null,
    nextIntervalMs: nextIntervalMs(),
  };
}
