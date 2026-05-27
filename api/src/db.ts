import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import Database from "better-sqlite3";

export type GenerationStatus =
  | "generated"
  | "mint_prepared"
  | "burn_confirmed"
  | "pinned"
  | "minted"
  | "mint_failed_pinned"
  | "failed";

export interface GenerationRow {
  id: string;
  wallet: string;
  file_name: string;
  mime: string;
  bytes: number;
  status: GenerationStatus;
  pinata_file_id: string | null;
  cid: string | null;
  image_url: string | null;
  pinata_group_id: string | null;
  storage_provider: string | null;
  burn_signature: string | null;
  burn_amount_raw: string | null;
  asset_id: string | null;
  mint_signature: string | null;
  badge_metadata_url: string | null;
  pfp_asset_id: string | null;
  pfp_mint_signature: string | null;
  pfp_image_url: string | null;
  pfp_metadata_url: string | null;
  nft_network: string | null;
  employee_name: string | null;
  department_score: string | null;
  clearance_level: number | null;
  clearance_percent: number | null;
  burn_status: string | null;
  burn_status_level: number | null;
  burn_status_percent: number | null;
  badge_title: string | null;
  fired: number | null;
  fired_at: number | null;
  resync_count: number | null;
  last_resync_signature: string | null;
  error: string | null;
  /** Global badge edition (assigned at generation time). */
  mint_number: number | null;
  created_at: number;
  updated_at: number;
}

const DB_PATH = path.resolve(
  process.cwd(),
  process.env.DB_PATH ?? "./data/printrn.sqlite",
);

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");
db.pragma("synchronous = NORMAL");
db.pragma("foreign_keys = ON");

/**
 * SQLite roles (high level):
 * - `wallet_holdings_cache` / `wallet_stake_cache`: hot path for $PRINTRN
 *   balances so we do not re-scan the chain on every office visit (TTL in
 *   `solana.ts`). `staked_balances` is filled by the background staking indexer.
 * - `generations`: mint / resync pipeline for badge images and metadata (not
 *   the same as “who is visiting” — the client passes the wallet on each API).
 * Backward chain walks stay in the indexer tick + rare stake fallbacks only.
 */

db.exec(`
CREATE TABLE IF NOT EXISTS generations (
  id               TEXT PRIMARY KEY,
  wallet           TEXT NOT NULL,
  file_name        TEXT NOT NULL,
  mime             TEXT NOT NULL,
  bytes            INTEGER NOT NULL,
  status           TEXT NOT NULL,
  pinata_file_id   TEXT,
  cid              TEXT,
  image_url        TEXT,
  pinata_group_id  TEXT,
  storage_provider TEXT,
  burn_signature   TEXT,
  burn_amount_raw  TEXT,
  asset_id         TEXT,
  mint_signature   TEXT,
  badge_metadata_url TEXT,
  pfp_asset_id     TEXT,
  pfp_mint_signature TEXT,
  pfp_image_url    TEXT,
  pfp_metadata_url TEXT,
  nft_network      TEXT,
  employee_name    TEXT,
  department_score TEXT,
  clearance_level  INTEGER,
  clearance_percent REAL,
  burn_status      TEXT,
  burn_status_level INTEGER,
  burn_status_percent REAL,
  badge_title      TEXT,
  fired            INTEGER,
  fired_at         INTEGER,
  resync_count     INTEGER,
  last_resync_signature TEXT,
  error            TEXT,
  mint_number      INTEGER,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_generations_wallet ON generations(wallet);
CREATE INDEX IF NOT EXISTS idx_generations_status ON generations(status);
CREATE INDEX IF NOT EXISTS idx_generations_cid ON generations(cid);
CREATE INDEX IF NOT EXISTS idx_generations_pinata_file_id
  ON generations(pinata_file_id);
CREATE INDEX IF NOT EXISTS idx_generations_updated_at
  ON generations(updated_at);

CREATE TABLE IF NOT EXISTS wallet_stake_cache (
  wallet      TEXT PRIMARY KEY,
  staked      REAL NOT NULL,
  fetched_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS wallet_holdings_cache (
  wallet            TEXT PRIMARY KEY,
  wallet_printrn    REAL NOT NULL,
  staked_printrn    REAL NOT NULL,
  total_printrn     REAL NOT NULL,
  decimals          INTEGER NOT NULL,
  token_program_id  TEXT NOT NULL,
  fetched_at        INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS staked_balances (
  wallet      TEXT PRIMARY KEY,
  staked_ui   REAL NOT NULL,
  staked_raw  TEXT NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_staked_balances_updated
  ON staked_balances(updated_at);

CREATE TABLE IF NOT EXISTS indexer_state (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS x_mention_entries (
  id               TEXT PRIMARY KEY,
  handle_lower     TEXT NOT NULL,
  display_handle   TEXT NOT NULL,
  tweet_id         TEXT NOT NULL UNIQUE,
  tweet_url        TEXT NOT NULL,
  text_preview     TEXT,
  points             INTEGER NOT NULL DEFAULT 1,
  status             TEXT NOT NULL DEFAULT 'approved',
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_x_mention_handle_lower ON x_mention_entries(handle_lower);
CREATE INDEX IF NOT EXISTS idx_x_mention_status ON x_mention_entries(status);

CREATE TABLE IF NOT EXISTS x_social_participant (
  handle_lower   TEXT PRIMARY KEY,
  disqualified   INTEGER NOT NULL DEFAULT 0,
  note           TEXT,
  updated_at     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS x_penalty_events (
  id             TEXT PRIMARY KEY,
  handle_lower   TEXT NOT NULL,
  points         INTEGER NOT NULL,
  reason         TEXT NOT NULL,
  ref_tweet_id   TEXT,
  created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_x_penalty_handle ON x_penalty_events(handle_lower);

CREATE TABLE IF NOT EXISTS site_runtime_config (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS vault_chat_messages (
  id            TEXT PRIMARY KEY,
  wallet        TEXT NOT NULL,
  display_name  TEXT NOT NULL,
  tier          INTEGER NOT NULL,
  text          TEXT NOT NULL,
  created_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_vault_chat_created
  ON vault_chat_messages(created_at);
CREATE INDEX IF NOT EXISTS idx_vault_chat_tier_created
  ON vault_chat_messages(tier, created_at);

CREATE TABLE IF NOT EXISTS x_follower_ids (
  user_id     TEXT PRIMARY KEY,
  synced_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_x_follower_synced ON x_follower_ids(synced_at);

CREATE TABLE IF NOT EXISTS x_ai_curation_runs (
  id                 TEXT PRIMARY KEY,
  created_at         INTEGER NOT NULL,
  finished_at        INTEGER,
  model              TEXT NOT NULL,
  tweets_considered  INTEGER NOT NULL DEFAULT 0,
  flagged_count      INTEGER NOT NULL DEFAULT 0,
  error              TEXT,
  summary            TEXT
);
`);

for (const [column, type] of [
  ["employee_name", "TEXT"],
  ["department_score", "TEXT"],
  ["clearance_level", "INTEGER"],
  ["clearance_percent", "REAL"],
  ["burn_status", "TEXT"],
  ["burn_status_level", "INTEGER"],
  ["burn_status_percent", "REAL"],
  ["badge_title", "TEXT"],
  ["fired", "INTEGER"],
  ["fired_at", "INTEGER"],
  ["resync_count", "INTEGER"],
  ["last_resync_signature", "TEXT"],
  ["badge_metadata_url", "TEXT"],
  ["pfp_asset_id", "TEXT"],
  ["pfp_mint_signature", "TEXT"],
  ["pfp_image_url", "TEXT"],
  ["pfp_metadata_url", "TEXT"],
  ["mint_number", "INTEGER"],
] as const) {
  try {
    db.exec(`ALTER TABLE generations ADD COLUMN ${column} ${type}`);
  } catch (err) {
    if (!String(err).includes("duplicate column name")) throw err;
  }
}

for (const [column, type] of [
  ["pfp_url", "TEXT"],
  ["revoked_at", "INTEGER"],
  ["author_id", "TEXT"],
] as const) {
  try {
    db.exec(`ALTER TABLE x_mention_entries ADD COLUMN ${column} ${type}`);
  } catch (err) {
    if (!String(err).includes("duplicate column name")) throw err;
  }
}

for (const [column, type] of [
  ["ai_quarantine", "INTEGER NOT NULL DEFAULT 0"],
  ["ai_quarantine_reason", "TEXT"],
  ["ai_quarantine_at", "INTEGER"],
] as const) {
  try {
    db.exec(`ALTER TABLE x_social_participant ADD COLUMN ${column} ${type}`);
  } catch (err) {
    if (!String(err).includes("duplicate column name")) throw err;
  }
}

const insertStmt = db.prepare(`
  INSERT INTO generations (
    id, wallet, file_name, mime, bytes, status,
    employee_name, department_score, clearance_level, clearance_percent,
    burn_status, burn_status_level, burn_status_percent,
    badge_title, fired, fired_at, resync_count, mint_number, created_at, updated_at
  ) VALUES (
    @id, @wallet, @file_name, @mime, @bytes, @status,
    @employee_name, @department_score, @clearance_level, @clearance_percent,
    @burn_status, @burn_status_level, @burn_status_percent,
    @badge_title, @fired, @fired_at, 0, @mint_number, @ts, @ts
  )
`);

const recordResyncStmt = db.prepare(`
  UPDATE generations
     SET fired = @fired,
         fired_at = CASE
           WHEN @fired = 1 AND fired_at IS NULL THEN @ts
           WHEN @fired = 0 THEN NULL
           ELSE fired_at
         END,
         department_score = COALESCE(@department_score, department_score),
         clearance_level = COALESCE(@clearance_level, clearance_level),
         clearance_percent = COALESCE(@clearance_percent, clearance_percent),
         badge_title = COALESCE(@badge_title, badge_title),
         pinata_file_id = COALESCE(@pinata_file_id, pinata_file_id),
         cid = COALESCE(@cid, cid),
         image_url = COALESCE(@image_url, image_url),
         badge_metadata_url = COALESCE(@badge_metadata_url, badge_metadata_url),
         pfp_image_url = COALESCE(@pfp_image_url, pfp_image_url),
         pfp_metadata_url = COALESCE(@pfp_metadata_url, pfp_metadata_url),
         resync_count = COALESCE(resync_count, 0) + 1,
         last_resync_signature = COALESCE(@last_resync_signature, last_resync_signature),
         updated_at = @ts
   WHERE id = @id
`);

const updateStatusStmt = db.prepare(`
  UPDATE generations
     SET status = @status,
         error = COALESCE(@error, error),
         updated_at = @ts
   WHERE id = @id
`);

const recordMintPreparedStmt = db.prepare(`
  UPDATE generations
     SET status = 'mint_prepared',
         burn_amount_raw = @burn_amount_raw,
         updated_at = @ts
   WHERE id = @id
`);

const recordBurnStmt = db.prepare(`
  UPDATE generations
     SET status = 'burn_confirmed',
         burn_signature = @burn_signature,
         burn_amount_raw = @burn_amount_raw,
         burn_status = COALESCE(@burn_status, burn_status),
         burn_status_level = COALESCE(@burn_status_level, burn_status_level),
         burn_status_percent = COALESCE(@burn_status_percent, burn_status_percent),
         updated_at = @ts
   WHERE id = @id
`);

const recordPinnedStmt = db.prepare(`
  UPDATE generations
     SET status = 'pinned',
         pinata_file_id = @pinata_file_id,
         cid = @cid,
         image_url = @image_url,
         pinata_group_id = @pinata_group_id,
         storage_provider = @storage_provider,
         updated_at = @ts
   WHERE id = @id
`);

const recordMintedStmt = db.prepare(`
  UPDATE generations
     SET status = 'minted',
         asset_id = @asset_id,
         mint_signature = @mint_signature,
         badge_metadata_url = COALESCE(@badge_metadata_url, badge_metadata_url),
         pfp_asset_id = COALESCE(@pfp_asset_id, pfp_asset_id),
         pfp_mint_signature = COALESCE(@pfp_mint_signature, pfp_mint_signature),
         pfp_image_url = COALESCE(@pfp_image_url, pfp_image_url),
         pfp_metadata_url = COALESCE(@pfp_metadata_url, pfp_metadata_url),
         nft_network = @nft_network,
         updated_at = @ts
   WHERE id = @id
`);

const findByIdStmt = db.prepare(
  `SELECT * FROM generations WHERE id = ?`,
);

const findByCidStmt = db.prepare(
  `SELECT * FROM generations WHERE cid = ?`,
);

const findByWalletStmt = db.prepare(
  `SELECT * FROM generations
    WHERE wallet = ?
    ORDER BY created_at DESC
    LIMIT ?`,
);

const findOrphansStmt = db.prepare(`
  SELECT * FROM generations
   WHERE pinata_file_id IS NOT NULL
     AND status IN ('pinned', 'mint_failed_pinned')
     AND updated_at < ?
   ORDER BY updated_at ASC
`);

const findMintedByWalletStmt = db.prepare(`
  SELECT * FROM generations
   WHERE wallet = ?
     AND status = 'minted'
     AND asset_id IS NOT NULL
   ORDER BY created_at DESC
`);

const findMintedByAssetStmt = db.prepare(`
  SELECT * FROM generations
   WHERE asset_id = ?
     AND status = 'minted'
   LIMIT 1
`);

/** Minimal minted row when the cNFT exists on-chain but the office DB missed the mint session. */
const insertMintedChainStubStmt = db.prepare(`
  INSERT INTO generations (
    id, wallet, file_name, mime, bytes, status,
    asset_id, mint_signature, nft_network,
    employee_name, mint_number,
    created_at, updated_at
  ) VALUES (
    @id, @wallet, @file_name, @mime, @bytes, 'minted',
    @asset_id, @mint_signature, @nft_network,
    @employee_name, @mint_number,
    @ts, @ts
  )
`);

const getWalletHoldingsCacheStmt = db.prepare(`
  SELECT wallet, wallet_printrn, staked_printrn, total_printrn,
         decimals, token_program_id, fetched_at
    FROM wallet_holdings_cache
   WHERE wallet = ?
   LIMIT 1
`);

const recordWalletHoldingsCacheStmt = db.prepare(`
  INSERT INTO wallet_holdings_cache (
    wallet, wallet_printrn, staked_printrn, total_printrn,
    decimals, token_program_id, fetched_at
  ) VALUES (
    @wallet, @wallet_printrn, @staked_printrn, @total_printrn,
    @decimals, @token_program_id, @fetched_at
  )
  ON CONFLICT(wallet) DO UPDATE SET
    wallet_printrn = excluded.wallet_printrn,
    staked_printrn = excluded.staked_printrn,
    total_printrn = excluded.total_printrn,
    decimals = excluded.decimals,
    token_program_id = excluded.token_program_id,
    fetched_at = excluded.fetched_at
`);

export function recordGenerated(input: {
  id: string;
  wallet: string;
  fileName: string;
  mime: string;
  bytes: number;
  employeeName?: string;
  departmentScore?: string;
  clearanceLevel?: number;
  clearancePercent?: number;
  burnStatus?: string;
  burnStatusLevel?: number;
  burnStatusPercent?: number;
  badgeTitle?: string;
  fired?: boolean;
  mintNumber?: number;
}): void {
  const now = Date.now();
  insertStmt.run({
    id: input.id,
    wallet: input.wallet,
    file_name: input.fileName,
    mime: input.mime,
    bytes: input.bytes,
    status: "generated",
    employee_name: input.employeeName ?? null,
    department_score: input.departmentScore ?? null,
    clearance_level: input.clearanceLevel ?? null,
    clearance_percent: input.clearancePercent ?? null,
    burn_status: input.burnStatus ?? null,
    burn_status_level: input.burnStatusLevel ?? null,
    burn_status_percent: input.burnStatusPercent ?? null,
    badge_title: input.badgeTitle ?? null,
    fired: input.fired ? 1 : 0,
    fired_at: input.fired ? now : null,
    mint_number: input.mintNumber ?? null,
    ts: now,
  });
}

export function recordResync(input: {
  id: string;
  fired: boolean;
  departmentScore?: string;
  clearanceLevel?: number;
  clearancePercent?: number;
  badgeTitle?: string;
  pinataFileId?: string | null;
  cid?: string | null;
  imageUrl?: string | null;
  badgeMetadataUrl?: string | null;
  pfpImageUrl?: string | null;
  pfpMetadataUrl?: string | null;
  lastResyncSignature?: string | null;
}): void {
  recordResyncStmt.run({
    id: input.id,
    fired: input.fired ? 1 : 0,
    department_score: input.departmentScore ?? null,
    clearance_level: input.clearanceLevel ?? null,
    clearance_percent: input.clearancePercent ?? null,
    badge_title: input.badgeTitle ?? null,
    pinata_file_id: input.pinataFileId ?? null,
    cid: input.cid ?? null,
    image_url: input.imageUrl ?? null,
    badge_metadata_url: input.badgeMetadataUrl ?? null,
    pfp_image_url: input.pfpImageUrl ?? null,
    pfp_metadata_url: input.pfpMetadataUrl ?? null,
    last_resync_signature: input.lastResyncSignature ?? null,
    ts: Date.now(),
  });
}

export function recordMintPrepared(input: {
  id: string;
  burnAmountRaw: string;
}): void {
  recordMintPreparedStmt.run({
    id: input.id,
    burn_amount_raw: input.burnAmountRaw,
    ts: Date.now(),
  });
}

export function recordBurnConfirmed(input: {
  id: string;
  burnSignature: string;
  burnAmountRaw: string;
  burnStatus?: string;
  burnStatusLevel?: number;
  burnStatusPercent?: number;
}): void {
  recordBurnStmt.run({
    id: input.id,
    burn_signature: input.burnSignature,
    burn_amount_raw: input.burnAmountRaw,
    burn_status: input.burnStatus ?? null,
    burn_status_level: input.burnStatusLevel ?? null,
    burn_status_percent: input.burnStatusPercent ?? null,
    ts: Date.now(),
  });
}

export function recordPinned(input: {
  id: string;
  pinataFileId: string | null;
  cid: string | null;
  imageUrl: string;
  pinataGroupId: string | null;
  storageProvider: string;
}): void {
  recordPinnedStmt.run({
    id: input.id,
    pinata_file_id: input.pinataFileId,
    cid: input.cid,
    image_url: input.imageUrl,
    pinata_group_id: input.pinataGroupId,
    storage_provider: input.storageProvider,
    ts: Date.now(),
  });
}

export function recordMinted(input: {
  id: string;
  assetId: string;
  mintSignature: string;
  nftNetwork: string;
  badgeMetadataUrl?: string | null;
  pfpAssetId?: string | null;
  pfpMintSignature?: string | null;
  pfpImageUrl?: string | null;
  pfpMetadataUrl?: string | null;
}): void {
  recordMintedStmt.run({
    id: input.id,
    asset_id: input.assetId,
    mint_signature: input.mintSignature,
    badge_metadata_url: input.badgeMetadataUrl ?? null,
    pfp_asset_id: input.pfpAssetId ?? null,
    pfp_mint_signature: input.pfpMintSignature ?? null,
    pfp_image_url: input.pfpImageUrl ?? null,
    pfp_metadata_url: input.pfpMetadataUrl ?? null,
    nft_network: input.nftNetwork,
    ts: Date.now(),
  });
}

export function recordError(input: {
  id: string;
  status: GenerationStatus;
  error: string;
}): void {
  updateStatusStmt.run({
    id: input.id,
    status: input.status,
    error: input.error,
    ts: Date.now(),
  });
}

export function findById(id: string): GenerationRow | null {
  return (findByIdStmt.get(id) as GenerationRow | undefined) ?? null;
}

export function findByCid(cid: string): GenerationRow | null {
  return (findByCidStmt.get(cid) as GenerationRow | undefined) ?? null;
}

export function listForWallet(
  wallet: string,
  limit = 50,
): GenerationRow[] {
  return findByWalletStmt.all(wallet, limit) as GenerationRow[];
}

export function findOrphans(
  olderThanMs = 24 * 60 * 60 * 1000,
): GenerationRow[] {
  const cutoff = Date.now() - olderThanMs;
  return findOrphansStmt.all(cutoff) as GenerationRow[];
}

export function findMintedByWallet(wallet: string): GenerationRow[] {
  return findMintedByWalletStmt.all(wallet) as GenerationRow[];
}

/** True if this wallet already has a completed badge mint in our DB. */
export function hasMintedBadgeForWallet(wallet: string): boolean {
  return findMintedByWallet(wallet).length > 0;
}

/** A different generation row than `mintId` already minted for this wallet (second-mint guard). */
export function findConflictingMintedBadge(
  wallet: string,
  mintId: string,
): GenerationRow | null {
  for (const row of findMintedByWallet(wallet)) {
    if (row.id !== mintId) return row;
  }
  return null;
}

export function findMintedByAssetId(assetId: string): GenerationRow | null {
  return (findMintedByAssetStmt.get(assetId) as GenerationRow | undefined) ?? null;
}

/**
 * Insert a minted generations row for a wallet-owned badge found only on-chain,
 * so `/api/badge/resync` can run. Refuses if this wallet already has a different
 * minted asset_id in the DB (one-badge policy).
 */
export function ensureMintedStubForChainBadge(input: {
  wallet: string;
  assetId: string;
  mintNumber: number | null;
  employeeName: string;
  nftNetwork: string;
}): GenerationRow | null {
  const existing = findMintedByAssetId(input.assetId);
  if (existing) return existing;
  for (const w of findMintedByWallet(input.wallet)) {
    if (w.asset_id && w.asset_id !== input.assetId) {
      return null;
    }
  }
  const id = `chain-${crypto.randomUUID()}`;
  const ts = Date.now();
  insertMintedChainStubStmt.run({
    id,
    wallet: input.wallet,
    file_name: "chain-office-link.bin",
    mime: "application/octet-stream",
    bytes: 1,
    asset_id: input.assetId,
    mint_signature: "printrn-office-chain-link",
    nft_network: input.nftNetwork,
    employee_name: input.employeeName,
    mint_number: input.mintNumber,
    ts,
  });
  return findMintedByAssetId(input.assetId);
}

const countMintedStmt = db.prepare(
  `SELECT COUNT(*) AS n FROM generations WHERE status = 'minted'`,
);

export function countMintedGlobal(): number {
  const row = countMintedStmt.get() as { n: number } | undefined;
  return row?.n ?? 0;
}

const maxMintNumberMintedStmt = db.prepare(
  `SELECT COALESCE(MAX(mint_number), 0) AS n FROM generations WHERE status = 'minted'`,
);

/** Highest reserved global edition among rows already marked minted. */
export function maxMintNumberMinted(): number {
  const row = maxMintNumberMintedStmt.get() as { n: number } | undefined;
  return row?.n ?? 0;
}

export interface WalletHoldingsCacheRow {
  wallet: string;
  wallet_printrn: number;
  staked_printrn: number;
  total_printrn: number;
  decimals: number;
  token_program_id: string;
  fetched_at: number;
}

export function getWalletHoldingsCache(
  wallet: string,
): WalletHoldingsCacheRow | null {
  return (
    (getWalletHoldingsCacheStmt.get(wallet) as WalletHoldingsCacheRow | undefined) ??
    null
  );
}

export function recordWalletHoldingsCache(input: {
  wallet: string;
  walletPrintrn: number;
  stakedPrintrn: number;
  totalPrintrn: number;
  decimals: number;
  tokenProgramId: string;
  fetchedAt?: number;
}): void {
  recordWalletHoldingsCacheStmt.run({
    wallet: input.wallet,
    wallet_printrn: input.walletPrintrn,
    staked_printrn: input.stakedPrintrn,
    total_printrn: input.totalPrintrn,
    decimals: input.decimals,
    token_program_id: input.tokenProgramId,
    fetched_at: input.fetchedAt ?? Date.now(),
  });
}

const getStakedBalanceStmt = db.prepare(`
  SELECT wallet, staked_ui, staked_raw, updated_at
    FROM staked_balances
   WHERE wallet = ?
   LIMIT 1
`);

const applyStakeDeltaStmt = db.prepare(`
  INSERT INTO staked_balances (wallet, staked_ui, staked_raw, updated_at)
  VALUES (@wallet, @ui_delta, CAST(@raw_delta AS TEXT), @ts)
  ON CONFLICT(wallet) DO UPDATE SET
    staked_ui  = MAX(0, staked_ui + excluded.staked_ui),
    staked_raw = CAST(
      MAX(0, CAST(staked_raw AS INTEGER) + CAST(excluded.staked_raw AS INTEGER))
      AS TEXT
    ),
    updated_at = excluded.updated_at
`);

const setStakedAbsoluteStmt = db.prepare(`
  INSERT INTO staked_balances (wallet, staked_ui, staked_raw, updated_at)
  VALUES (@wallet, @ui, @raw, @ts)
  ON CONFLICT(wallet) DO UPDATE SET
    staked_ui  = excluded.staked_ui,
    staked_raw = excluded.staked_raw,
    updated_at = excluded.updated_at
`);

const getIndexerStateStmt = db.prepare(
  `SELECT value FROM indexer_state WHERE key = ?`,
);

const setIndexerStateStmt = db.prepare(`
  INSERT INTO indexer_state (key, value)
  VALUES (@key, @value)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value
`);

export interface StakedBalanceRow {
  wallet: string;
  staked_ui: number;
  staked_raw: string;
  updated_at: number;
}

export function getStakedBalanceRow(wallet: string): StakedBalanceRow | null {
  return (
    (getStakedBalanceStmt.get(wallet) as StakedBalanceRow | undefined) ?? null
  );
}

const topStakersStmt = db.prepare(`
  SELECT wallet, staked_ui, staked_raw, updated_at
    FROM staked_balances
   WHERE staked_ui > 0
   ORDER BY staked_ui DESC
   LIMIT ?
`);

const countActiveStakersStmt = db.prepare(
  `SELECT COUNT(*) AS n FROM staked_balances WHERE staked_ui > 0`,
);

const totalStakedStmt = db.prepare(
  `SELECT COALESCE(SUM(staked_ui), 0) AS total FROM staked_balances WHERE staked_ui > 0`,
);

export function getTopStakers(limit: number): StakedBalanceRow[] {
  const n = Math.max(1, Math.min(500, Math.floor(limit)));
  return topStakersStmt.all(n) as StakedBalanceRow[];
}

export function getStakingTotals(): { activeStakers: number; totalStaked: number } {
  const a = countActiveStakersStmt.get() as { n: number };
  const t = totalStakedStmt.get() as { total: number };
  return { activeStakers: a.n, totalStaked: t.total };
}

export function applyStakeDelta(input: {
  wallet: string;
  uiDelta: number;
  rawDelta: bigint;
}): void {
  const existing = getStakedBalanceRow(input.wallet);
  if (!existing && (input.uiDelta <= 0 || input.rawDelta <= 0n)) {
    setStakedAbsolute({
      wallet: input.wallet,
      ui: 0,
      raw: 0n,
    });
    return;
  }
  applyStakeDeltaStmt.run({
    wallet: input.wallet,
    ui_delta: input.uiDelta,
    raw_delta: input.rawDelta.toString(),
    ts: Date.now(),
  });
}

export function setStakedAbsolute(input: {
  wallet: string;
  ui: number;
  raw: bigint;
}): void {
  setStakedAbsoluteStmt.run({
    wallet: input.wallet,
    ui: input.ui,
    raw: input.raw.toString(),
    ts: Date.now(),
  });
}

export function getIndexerState(key: string): string | null {
  const row = getIndexerStateStmt.get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setIndexerState(key: string, value: string): void {
  setIndexerStateStmt.run({ key, value });
}

/** Public / @printrintrn (and common @printrnintrn typo) in tweet text for quality gate. */
export function textMentionsPrintrn(text: string): boolean {
  const t = text.toLowerCase();
  if (t.includes("$printrn")) return true;
  if (t.includes("@printrintrn")) return true;
  if (t.includes("@printrnintrn")) return true;
  return false;
}

export interface XMentionLeaderboardRow {
  handle_lower: string;
  display_handle: string;
  points: number;
  mention_count: number;
  pfp_url: string | null;
  /** Pending review — shown after rank 3 on the public leaderboard. */
  ai_quarantine_pending?: boolean;
}

const aiQuarantineHandlesStmt = db.prepare(`
  SELECT handle_lower FROM x_social_participant WHERE ai_quarantine = 1
`);

function loadAiQuarantineHandleSet(): Set<string> {
  const rows = aiQuarantineHandlesStmt.all() as { handle_lower: string }[];
  return new Set(rows.map((r) => r.handle_lower));
}

function rowSortCmp(
  a: XMentionLeaderboardRow,
  b: XMentionLeaderboardRow,
): number {
  if (b.points !== a.points) return b.points - a.points;
  if (b.mention_count !== a.mention_count) return b.mention_count - a.mention_count;
  return a.handle_lower.localeCompare(b.handle_lower);
}

/** Trusted top 3 by points, then all AI-quarantine pending, then remaining trusted. */
function orderLeaderboardWithAiQuarantine(
  rows: XMentionLeaderboardRow[],
  quarantine: Set<string>,
): XMentionLeaderboardRow[] {
  const trusted = rows
    .filter((r) => !quarantine.has(r.handle_lower))
    .sort(rowSortCmp);
  const quarantined = rows
    .filter((r) => quarantine.has(r.handle_lower))
    .sort(rowSortCmp);
  const top3 = trusted.slice(0, 3);
  const restTrusted = trusted.slice(3);
  const merged = [...top3, ...quarantined, ...restTrusted];
  for (const r of merged) {
    r.ai_quarantine_pending = quarantine.has(r.handle_lower);
  }
  return merged;
}

const mentionAggStmt = db.prepare(`
  SELECT
    handle_lower AS handle_lower,
    MAX(display_handle) AS display_handle,
    SUM(points) AS mention_pts,
    COUNT(*) AS mention_count,
    MAX(pfp_url) AS pfp_url
  FROM x_mention_entries
  WHERE status = 'approved'
    AND revoked_at IS NULL
    AND handle_lower NOT IN (
      SELECT handle_lower FROM x_social_participant WHERE disqualified = 1
    )
  GROUP BY handle_lower
`);

const penaltyAggStmt = db.prepare(`
  SELECT handle_lower AS handle_lower, SUM(points) AS pen_pts
  FROM x_penalty_events
  WHERE handle_lower NOT IN (
    SELECT handle_lower FROM x_social_participant WHERE disqualified = 1
  )
  GROUP BY handle_lower
`);

export function getXMentionLeaderboard(
  limit: number,
  opts?: { skipAiReorder?: boolean },
): XMentionLeaderboardRow[] {
  const n = Math.max(1, Math.min(500, Math.floor(limit)));
  const mentions = mentionAggStmt.all() as {
    handle_lower: string;
    display_handle: string;
    mention_pts: number;
    mention_count: number;
    pfp_url: string | null;
  }[];
  const pens = penaltyAggStmt.all() as {
    handle_lower: string;
    pen_pts: number;
  }[];
  const penMap = new Map<string, number>();
  for (const p of pens) {
    penMap.set(p.handle_lower, p.pen_pts);
  }
  const rows: XMentionLeaderboardRow[] = [];
  for (const m of mentions) {
    const pen = penMap.get(m.handle_lower) ?? 0;
    penMap.delete(m.handle_lower);
    const points = m.mention_pts + pen;
    if (points === 0) continue;
    rows.push({
      handle_lower: m.handle_lower,
      display_handle: m.display_handle,
      points,
      mention_count: m.mention_count,
      pfp_url: normalizeXProfileImageUrl(m.pfp_url ?? null),
    });
  }
  for (const [handle_lower, pen_pts] of penMap) {
    if (pen_pts === 0) continue;
    rows.push({
      handle_lower,
      display_handle: `@${handle_lower}`,
      points: pen_pts,
      mention_count: 0,
      pfp_url: null,
    });
  }
  rows.sort(rowSortCmp);
  const quarantine = loadAiQuarantineHandleSet();
  if (opts?.skipAiReorder) {
    for (const r of rows) {
      r.ai_quarantine_pending = quarantine.has(r.handle_lower);
    }
    return rows.slice(0, n);
  }
  const ordered = orderLeaderboardWithAiQuarantine(rows, quarantine);
  return ordered.slice(0, n);
}

export function getXMentionLeaderboardStats(): {
  totalShoutouts: number;
  uniqueHandles: number;
  lastCreditedAt: number | null;
} {
  const row = db
    .prepare(
      `
    SELECT
      COUNT(*) AS total_shoutouts,
      COUNT(DISTINCT handle_lower) AS unique_handles,
      MAX(created_at) AS last_credited_at
    FROM x_mention_entries
    WHERE status = 'approved'
      AND revoked_at IS NULL
      AND handle_lower NOT IN (
        SELECT handle_lower FROM x_social_participant WHERE disqualified = 1
      )
  `,
    )
    .get() as
    | {
        total_shoutouts: number;
        unique_handles: number;
        last_credited_at: number | null;
      }
    | undefined;
  return {
    totalShoutouts: row?.total_shoutouts ?? 0,
    uniqueHandles: row?.unique_handles ?? 0,
    lastCreditedAt: row?.last_credited_at ?? null,
  };
}

const listTweetIdsForHandleStmt = db.prepare(`
  SELECT tweet_id
  FROM x_mention_entries
  WHERE handle_lower = ?
    AND status = 'approved'
    AND revoked_at IS NULL
  ORDER BY created_at DESC
  LIMIT ?
`);

export function listApprovedTweetIdsForHandle(
  handleLower: string,
  limit: number,
): string[] {
  const lim = Math.max(1, Math.min(500, Math.floor(limit)));
  const rows = listTweetIdsForHandleStmt.all(handleLower, lim) as {
    tweet_id: string;
  }[];
  return rows.map((r) => r.tweet_id);
}

const listMentionsForAiCurationStmt = db.prepare(`
  SELECT tweet_id, handle_lower, display_handle, text_preview, created_at
  FROM x_mention_entries
  WHERE status = 'approved'
    AND revoked_at IS NULL
    AND handle_lower NOT IN (
      SELECT handle_lower FROM x_social_participant WHERE disqualified = 1
    )
  ORDER BY created_at DESC
  LIMIT ?
`);

export function listApprovedMentionsForAiCuration(limit: number): Array<{
  tweet_id: string;
  handle_lower: string;
  display_handle: string;
  text_preview: string | null;
  created_at: number;
}> {
  const lim = Math.max(1, Math.min(2000, Math.floor(limit)));
  return listMentionsForAiCurationStmt.all(lim) as Array<{
    tweet_id: string;
    handle_lower: string;
    display_handle: string;
    text_preview: string | null;
    created_at: number;
  }>;
}

const listApprovedMentionsForFeedStmt = db.prepare(`
  SELECT
    tweet_id,
    tweet_url,
    handle_lower,
    display_handle,
    text_preview,
    pfp_url,
    created_at
  FROM x_mention_entries
  WHERE status = 'approved'
    AND revoked_at IS NULL
    AND handle_lower NOT IN (
      SELECT handle_lower FROM x_social_participant WHERE disqualified = 1
    )
  ORDER BY created_at DESC
  LIMIT ?
`);

const listApprovedMentionsForFeedByHandleStmt = db.prepare(`
  SELECT
    tweet_id,
    tweet_url,
    handle_lower,
    display_handle,
    text_preview,
    pfp_url,
    created_at
  FROM x_mention_entries
  WHERE status = 'approved'
    AND revoked_at IS NULL
    AND handle_lower = ?
    AND handle_lower NOT IN (
      SELECT handle_lower FROM x_social_participant WHERE disqualified = 1
    )
  ORDER BY created_at DESC
  LIMIT ?
`);

export function listApprovedMentionsForFeed(limit: number): Array<{
  tweet_id: string;
  tweet_url: string;
  handle_lower: string;
  display_handle: string;
  text_preview: string | null;
  pfp_url: string | null;
  created_at: number;
}> {
  const lim = Math.max(1, Math.min(100, Math.floor(limit)));
  return listApprovedMentionsForFeedStmt.all(lim) as Array<{
    tweet_id: string;
    tweet_url: string;
    handle_lower: string;
    display_handle: string;
    text_preview: string | null;
    pfp_url: string | null;
    created_at: number;
  }>;
}

export function listApprovedMentionsForFeedByHandle(
  handleLower: string,
  limit: number,
): Array<{
  tweet_id: string;
  tweet_url: string;
  handle_lower: string;
  display_handle: string;
  text_preview: string | null;
  pfp_url: string | null;
  created_at: number;
}> {
  const lim = Math.max(1, Math.min(100, Math.floor(limit)));
  return listApprovedMentionsForFeedByHandleStmt.all(
    handleLower.trim().replace(/^@/, "").toLowerCase(),
    lim,
  ) as Array<{
    tweet_id: string;
    tweet_url: string;
    handle_lower: string;
    display_handle: string;
    text_preview: string | null;
    pfp_url: string | null;
    created_at: number;
  }>;
}

const getMentionByTweetIdStmt = db.prepare(`
  SELECT handle_lower, status, revoked_at
  FROM x_mention_entries
  WHERE tweet_id = ?
`);

const revokeMentionStmt = db.prepare(`
  UPDATE x_mention_entries
  SET revoked_at = @ts, updated_at = @ts
  WHERE tweet_id = @tid
    AND status = 'approved'
    AND revoked_at IS NULL
`);

const insertPenaltyStmt = db.prepare(`
  INSERT INTO x_penalty_events (id, handle_lower, points, reason, ref_tweet_id, created_at)
  VALUES (@id, @handle_lower, @points, @reason, @ref_tweet_id, @ts)
`);

export function revokeXMentionByTweetIdAndPenalize(tweetId: string): {
  didRevoke: boolean;
  handle_lower: string | null;
} {
  const tid = tweetId.trim();
  if (!/^\d{5,32}$/.test(tid)) {
    return { didRevoke: false, handle_lower: null };
  }
  const row = getMentionByTweetIdStmt.get(tid) as
    | { handle_lower: string; status: string; revoked_at: number | null }
    | undefined;
  if (!row || row.status !== "approved" || row.revoked_at != null) {
    return { didRevoke: false, handle_lower: null };
  }
  const ts = Date.now();
  let didRevoke = false;
  const tx = db.transaction(() => {
    const info = revokeMentionStmt.run({ tid, ts });
    if (info.changes > 0) {
      insertPenaltyStmt.run({
        id: crypto.randomUUID(),
        handle_lower: row.handle_lower,
        points: -1,
        reason: "tweet_removed_or_unavailable",
        ref_tweet_id: tid,
        ts,
      });
      didRevoke = true;
    }
  });
  tx();
  return { didRevoke, handle_lower: didRevoke ? row.handle_lower : null };
}

const getRuntimeCfgStmt = db.prepare(
  `SELECT value FROM site_runtime_config WHERE key = ?`,
);
const upsertRuntimeCfgStmt = db.prepare(`
  INSERT INTO site_runtime_config (key, value, updated_at)
  VALUES (@key, @value, @ts)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
`);

export function getRuntimeConfigValue(key: string): string | null {
  const r = getRuntimeCfgStmt.get(key) as { value: string } | undefined;
  return r?.value ?? null;
}

export function setRuntimeConfigValue(key: string, value: string): void {
  upsertRuntimeCfgStmt.run({
    key: key.slice(0, 120),
    value: value.slice(0, 16000),
    ts: Date.now(),
  });
}

export function listRuntimeConfigKeys(prefix: string): { key: string; value: string }[] {
  const rows = db
    .prepare(
      `SELECT key, value FROM site_runtime_config WHERE key LIKE ? ORDER BY key`,
    )
    .all(`${prefix}%`) as { key: string; value: string }[];
  return rows;
}

export interface VaultChatMessageRow {
  id: string;
  wallet: string;
  display_name: string;
  tier: number;
  text: string;
  created_at: number;
}

const insertVaultChatMessageStmt = db.prepare(`
  INSERT INTO vault_chat_messages (
    id, wallet, display_name, tier, text, created_at
  ) VALUES (
    @id, @wallet, @display_name, @tier, @text, @created_at
  )
`);

const pruneVaultChatMessagesStmt = db.prepare(`
  DELETE FROM vault_chat_messages WHERE created_at < ?
`);

const clearVaultChatMessagesStmt = db.prepare(`
  DELETE FROM vault_chat_messages
`);

const listVaultChatMessagesStmt = db.prepare(`
  SELECT id, wallet, display_name, tier, text, created_at
  FROM vault_chat_messages
  WHERE created_at >= @since
    AND (@reveal_all = 1 OR tier <= @clearance)
  ORDER BY created_at DESC
  LIMIT @limit
`);

export function insertVaultChatMessage(input: {
  wallet: string;
  displayName: string;
  tier: number;
  text: string;
  createdAt?: number;
}): VaultChatMessageRow {
  const createdAt = input.createdAt ?? Date.now();
  const row: VaultChatMessageRow = {
    id: crypto.randomUUID(),
    wallet: input.wallet.trim(),
    display_name: input.displayName.trim().slice(0, 64) || "anon",
    tier: Math.max(1, Math.min(5, Math.floor(Number(input.tier) || 1))),
    text: input.text.trim().slice(0, 480),
    created_at: createdAt,
  };
  insertVaultChatMessageStmt.run(row);
  return row;
}

export function pruneVaultChatMessages(retainMs: number): number {
  const cutoff = Date.now() - Math.max(0, Math.floor(retainMs));
  const info = pruneVaultChatMessagesStmt.run(cutoff);
  return Number(info.changes || 0);
}

export function clearVaultChatMessages(): number {
  const info = clearVaultChatMessagesStmt.run();
  return Number(info.changes || 0);
}

export function listVaultChatMessages(input: {
  retainMs: number;
  clearance: number;
  revealAll: boolean;
  limit?: number;
}): VaultChatMessageRow[] {
  const rows = listVaultChatMessagesStmt.all({
    since: Date.now() - Math.max(0, Math.floor(input.retainMs)),
    clearance: Math.max(0, Math.min(5, Math.floor(Number(input.clearance) || 0))),
    reveal_all: input.revealAll ? 1 : 0,
    limit: Math.max(1, Math.min(500, Math.floor(Number(input.limit ?? 200) || 200))),
  }) as VaultChatMessageRow[];
  return rows.reverse();
}

const upsertXFollowerStmt = db.prepare(`
  INSERT INTO x_follower_ids (user_id, synced_at)
  VALUES (@id, @ts)
  ON CONFLICT(user_id) DO UPDATE SET synced_at = excluded.synced_at
`);

const hasXFollowerStmt = db.prepare(
  `SELECT 1 AS x FROM x_follower_ids WHERE user_id = ? LIMIT 1`,
);

const countXFollowersStmt = db.prepare(
  `SELECT COUNT(*) AS c FROM x_follower_ids`,
);

export function upsertXFollowerIds(userIds: string[]): void {
  const ts = Date.now();
  const tx = db.transaction((ids: string[]) => {
    for (const id of ids) {
      if (!/^\d+$/.test(id)) continue;
      upsertXFollowerStmt.run({ id, ts });
    }
  });
  tx(userIds);
}

export function hasXFollowerId(userId: string): boolean {
  if (!/^\d+$/.test(userId)) return false;
  const row = hasXFollowerStmt.get(userId) as { x: number } | undefined;
  return Boolean(row);
}

export function countXFollowerIds(): number {
  const row = countXFollowersStmt.get() as { c: number } | undefined;
  return row?.c ?? 0;
}

/** X API returns profile_image_url as http://pbs.twimg.com/... — normalize for HTTPS pages and storage. */
export function normalizeXProfileImageUrl(
  raw: string | null | undefined,
): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.trim();
  if (!t.startsWith("http://") && !t.startsWith("https://")) return null;
  const u = t.startsWith("http://")
    ? `https://${t.slice("http://".length)}`
    : t;
  return u.slice(0, 512);
}

function normalizeXHandle(raw: string): { lower: string; display: string } {
  const trimmed = raw.trim().replace(/^@+/, "");
  if (!trimmed || trimmed.length > 15) {
    throw new Error("invalid X handle");
  }
  if (!/^[A-Za-z0-9_]+$/.test(trimmed)) {
    throw new Error("invalid X handle characters");
  }
  const lower = trimmed.toLowerCase();
  return { lower, display: `@${lower}` };
}

const isXParticipantDisqualifiedStmt = db.prepare(`
  SELECT 1 AS x
  FROM x_social_participant
  WHERE handle_lower = ?
    AND disqualified = 1
  LIMIT 1
`);

function isXParticipantDisqualifiedLower(handleLower: string): boolean {
  const row = isXParticipantDisqualifiedStmt.get(handleLower) as
    | { x: number }
    | undefined;
  return Boolean(row);
}

export function isXParticipantDisqualified(handle: string): boolean {
  const { lower } = normalizeXHandle(handle);
  return isXParticipantDisqualifiedLower(lower);
}

const insertXMentionStmt = db.prepare(`
  INSERT INTO x_mention_entries (
    id, handle_lower, display_handle, tweet_id, tweet_url,
    text_preview, points, status, pfp_url, author_id, revoked_at,
    created_at, updated_at
  ) VALUES (
    @id, @handle_lower, @display_handle, @tweet_id, @tweet_url,
    @text_preview, @points, @status, @pfp_url, @author_id, NULL,
    @ts, @ts
  )
`);

export function insertXMentionEntry(input: {
  handle: string;
  tweetId: string;
  tweetUrl: string;
  textPreview: string;
  points?: number;
  status?: "pending" | "approved" | "rejected";
  requirePrintrnInText: boolean;
  pfpUrl?: string | null;
  authorId?: string | null;
}): { id: string } {
  const { lower, display } = normalizeXHandle(input.handle);
  if (isXParticipantDisqualifiedLower(lower)) {
    throw new Error("X handle is blacklisted");
  }
  const tweetId = input.tweetId.trim();
  if (!/^\d{5,32}$/.test(tweetId)) {
    throw new Error("tweetId must be a numeric snowflake id");
  }
  const tweetUrl = input.tweetUrl.trim();
  if (!tweetUrl.startsWith("http")) {
    throw new Error("tweetUrl must be an absolute URL");
  }
  if (input.requirePrintrnInText && !textMentionsPrintrn(input.textPreview)) {
    throw new Error(
      "textPreview must include $PRINTRN or @printrintrn (meaningful shoutout)",
    );
  }
  const points = Math.max(
    1,
    Math.min(10, Math.floor(Number(input.points ?? 1) || 1)),
  );
  const status = input.status ?? "approved";
  if (status !== "pending" && status !== "approved" && status !== "rejected") {
    throw new Error("invalid status");
  }
  const id = crypto.randomUUID();
  const ts = Date.now();
  const pfp =
    typeof input.pfpUrl === "string" && input.pfpUrl.trim().startsWith("http")
      ? normalizeXProfileImageUrl(input.pfpUrl)
      : null;
  const aid =
    typeof input.authorId === "string" && /^\d+$/.test(input.authorId.trim())
      ? input.authorId.trim()
      : null;
  insertXMentionStmt.run({
    id,
    handle_lower: lower,
    display_handle: display,
    tweet_id: tweetId,
    tweet_url: tweetUrl,
    text_preview: input.textPreview.trim().slice(0, 500),
    points,
    status,
    pfp_url: pfp,
    author_id: aid,
    ts,
  });
  return { id };
}

const upsertXParticipantStmt = db.prepare(`
  INSERT INTO x_social_participant (handle_lower, disqualified, note, updated_at)
  VALUES (@handle_lower, @disqualified, @note, @ts)
  ON CONFLICT(handle_lower) DO UPDATE SET
    disqualified = excluded.disqualified,
    note = excluded.note,
    updated_at = excluded.updated_at
`);

export function setXParticipantDisqualified(input: {
  handle: string;
  disqualified: boolean;
  note?: string | null;
}): void {
  const { lower } = normalizeXHandle(input.handle);
  upsertXParticipantStmt.run({
    handle_lower: lower,
    disqualified: input.disqualified ? 1 : 0,
    note: input.note?.trim() ? input.note.trim().slice(0, 500) : null,
    ts: Date.now(),
  });
}

const rejectXMentionByTweetIdStmt = db.prepare(`
  UPDATE x_mention_entries
  SET status = 'rejected', updated_at = @ts
  WHERE tweet_id = @tid
`);

const deleteXMentionByTweetIdStmt = db.prepare(`
  DELETE FROM x_mention_entries WHERE tweet_id = @tid
`);

/** Reject = ignore off leaderboard (no −1 penalty). Delete = remove row. */
export function moderateXMentionByTweetId(input: {
  tweetId: string;
  action: "reject" | "delete";
}): { changes: number } {
  const tid = input.tweetId.trim();
  if (!/^\d{5,32}$/.test(tid)) {
    throw new Error("tweetId must be a numeric snowflake id");
  }
  const ts = Date.now();
  if (input.action === "delete") {
    const info = deleteXMentionByTweetIdStmt.run({ tid });
    return { changes: info.changes };
  }
  const info = rejectXMentionByTweetIdStmt.run({ tid, ts });
  return { changes: info.changes };
}

const setAiQuarantineStmt = db.prepare(`
  INSERT INTO x_social_participant (
    handle_lower, disqualified, note, updated_at, ai_quarantine, ai_quarantine_reason, ai_quarantine_at
  ) VALUES (
    @handle_lower, 0, NULL, @ts, 1, @reason, @qat
  )
  ON CONFLICT(handle_lower) DO UPDATE SET
    ai_quarantine = 1,
    ai_quarantine_reason = excluded.ai_quarantine_reason,
    ai_quarantine_at = excluded.ai_quarantine_at,
    updated_at = excluded.updated_at
`);

export function setParticipantAiQuarantine(input: {
  handle: string;
  reason: string;
}): void {
  const { lower } = normalizeXHandle(input.handle);
  const ts = Date.now();
  const reason =
    input.reason.trim().slice(0, 500) || "flagged by AI curation";
  setAiQuarantineStmt.run({
    handle_lower: lower,
    reason,
    qat: ts,
    ts,
  });
}

const clearAiQuarantineStmt = db.prepare(`
  UPDATE x_social_participant
  SET ai_quarantine = 0,
      ai_quarantine_reason = NULL,
      ai_quarantine_at = NULL,
      updated_at = @ts
  WHERE handle_lower = @handle_lower
`);

export function clearParticipantAiQuarantine(handle: string): {
  changes: number;
} {
  const { lower } = normalizeXHandle(handle);
  const info = clearAiQuarantineStmt.run({
    handle_lower: lower,
    ts: Date.now(),
  });
  return { changes: info.changes };
}

const insertAiCurationRunStmt = db.prepare(`
  INSERT INTO x_ai_curation_runs (
    id, created_at, finished_at, model, tweets_considered, flagged_count, error, summary
  ) VALUES (@id, @c0, @done, @model, @tc, @fc, @err, @sum)
`);

export function insertAiCurationRun(input: {
  id: string;
  createdAt: number;
  finishedAt: number | null;
  model: string;
  tweetsConsidered: number;
  flaggedCount: number;
  error: string | null;
  summary: string | null;
}): void {
  insertAiCurationRunStmt.run({
    id: input.id,
    c0: input.createdAt,
    done: input.finishedAt,
    model: input.model.slice(0, 80),
    tc: input.tweetsConsidered,
    fc: input.flaggedCount,
    err: input.error ? input.error.slice(0, 2000) : null,
    sum: input.summary ? input.summary.slice(0, 8000) : null,
  });
}

export interface AiCurationRunRow {
  id: string;
  created_at: number;
  finished_at: number | null;
  model: string;
  tweets_considered: number;
  flagged_count: number;
  error: string | null;
  summary: string | null;
}

export function getLastAiCurationRun(): AiCurationRunRow | null {
  const r = db
    .prepare(
      `SELECT id, created_at, finished_at, model, tweets_considered, flagged_count, error, summary
       FROM x_ai_curation_runs ORDER BY created_at DESC LIMIT 1`,
    )
    .get() as AiCurationRunRow | undefined;
  return r ?? null;
}

export function listAiQuarantineParticipants(): Array<{
  handle_lower: string;
  ai_quarantine_reason: string | null;
  ai_quarantine_at: number | null;
}> {
  return db
    .prepare(
      `SELECT handle_lower, ai_quarantine_reason, ai_quarantine_at
       FROM x_social_participant
       WHERE ai_quarantine = 1
       ORDER BY ai_quarantine_at DESC`,
    )
    .all() as Array<{
      handle_lower: string;
      ai_quarantine_reason: string | null;
      ai_quarantine_at: number | null;
    }>;
}

export function getDb(): Database.Database {
  return db;
}
