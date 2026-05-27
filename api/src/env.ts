import dotenv from "dotenv";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
dotenv.config({ path: path.join(apiRoot, ".env") });
const envLocalPath = path.join(apiRoot, ".env.local");
if (fs.existsSync(envLocalPath)) {
  dotenv.config({ path: envLocalPath, override: true });
}
import { Keypair, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";

const REQUIRED = [
  "GEMINI_API_KEY",
  "HELIUS_API_KEY",
  "MINT_AUTHORITY_SECRET_KEY",
  "PRINTRN_MINT",
  "PRINTRN_STAKING_VAULT_OWNER",
  "PRINTRN_STAKING_VAULT_TOKEN_ACCOUNT",
] as const;

for (const key of REQUIRED) {
  if (!process.env[key]) {
    console.error(`[printrn-api] Missing required env var: ${key}`);
    process.exit(1);
  }
}

function normalizeBearerToken(raw: string): string {
  let t = raw.trim();
  if (
    (t.startsWith('"') && t.endsWith('"')) ||
    (t.startsWith("'") && t.endsWith("'"))
  ) {
    t = t.slice(1, -1);
  }
  t = t.trim();
  /** Tokens copied from URL-encoded contexts often include %2B / %3D; X expects decoded. */
  try {
    return decodeURIComponent(t).trim();
  } catch {
    return t.replace(/%2B/gi, "+").replace(/%3D/gi, "=").trim();
  }
}

function parseXMentionIndexerEnabled(): boolean {
  const raw = process.env.X_MENTION_INDEXER_ENABLED;
  return String(raw ?? "false").toLowerCase() === "true";
}

const publicBaseUrl =
  process.env.PUBLIC_BASE_URL?.replace(/\/$/, "") ??
  `http://127.0.0.1:${process.env.PORT ?? 3001}`;

export const env = {
  port: Number(process.env.PORT ?? 3001),
  maxImageBytes: Number(process.env.MAX_IMAGE_BYTES ?? 10 * 1024 * 1024),
  staticSiteDir: process.env.STATIC_SITE_DIR ?? "",
  mintsDir: process.env.MINTS_DIR ?? "./public/mints",
  hatReferenceUrl: process.env.HAT_REFERENCE_URL ?? "",
  publicBaseUrl,

  gemini: {
    apiKey: process.env.GEMINI_API_KEY!,
    imageModel: process.env.GEMINI_IMAGE_MODEL ?? "gemini-2.5-flash-image",
    textModel: process.env.GEMINI_TEXT_MODEL ?? "gemini-2.5-flash",
  },

  helius: {
    apiKey: process.env.HELIUS_API_KEY!,
  },

  printrn: {
    network: process.env.PRINTRN_NETWORK ?? "mainnet-beta",
    mint: new PublicKey(process.env.PRINTRN_MINT!),
    stakingVaultOwner: new PublicKey(
      process.env.PRINTRN_STAKING_VAULT_OWNER!,
    ),
    stakingVaultTokenAccount: new PublicKey(
      process.env.PRINTRN_STAKING_VAULT_TOKEN_ACCOUNT!,
    ),
    initialSupply: Number(process.env.PRINTRN_INITIAL_SUPPLY ?? 1_000_000_000),
    creatorWallet: new PublicKey(
      process.env.PRINTRN_CREATOR_WALLET ??
        "B4WzggSA51jPUS11rAvJ5a6uaq4cJZ5wFphTgntNmMLf",
    ),
  },

  nft: {
    network: process.env.NFT_NETWORK ?? "devnet",
    /**
     * authority: server MINT_AUTHORITY pays cNFT mint tx fees (sponsored).
     * user: connected wallet is fee payer + last signer (matches mainnet-style self-paid gas).
     * user mode requires NFT_USE_OWN_TREE=true (Helius mint API path is not supported).
     */
    mintFeePayer:
      (process.env.NFT_MINT_FEE_PAYER ?? "authority").toLowerCase() === "user"
        ? "user"
        : "authority",
    mintAuthority: loadKeypair(process.env.MINT_AUTHORITY_SECRET_KEY!),
    collectionMintKeypair: loadOptionalKeypairFromEnv([
      "NFT_COLLECTION_MINT_SECRET_KEY",
      "NFT_COLLECTION_MINT_KEYPAIR_PATH",
    ]),
    collectionMint: collectionMintPublicKey(),
    merkleTree: process.env.NFT_MERKLE_TREE
      ? new PublicKey(process.env.NFT_MERKLE_TREE)
      : null,
    useOwnTree: (process.env.NFT_USE_OWN_TREE ?? "true").toLowerCase() !== "false",
    /** Prefix + edition label, then sliced to 32 chars for on-chain + JSON name. */
    badgeNamePrefix: (process.env.NFT_BADGE_NAME_PREFIX ?? "PRINTRN Badge #").slice(
      0,
      28,
    ),
    badgeSymbol: (process.env.NFT_BADGE_SYMBOL ?? "PRINTRN").replace(/\s+/g, "").slice(
      0,
      10,
    ),
    badgeDescriptionMint:
      process.env.NFT_BADGE_DESCRIPTION_MINT ??
      "Official PRINTRN Employee Badge. Live traits reflect your wallet's $PRINTRN balance, stake, burn tier, and clearance — minted from The Office.",
    badgeDescriptionResync:
      process.env.NFT_BADGE_DESCRIPTION_RESYNC ??
      "Updated PRINTRN Employee Badge. Traits refreshed from your wallet's latest $PRINTRN data.",
    metadataExternalUrl: (
      process.env.NFT_METADATA_EXTERNAL_URL ?? "https://printrn.online"
    ).replace(/\/$/, ""),
  },

  // Minimum USD notional of $PRINTRN (held + staked) to pass the office gate.
  // This is not a token burn — see burnUsdAmount / resyncBurnUsdAmount.
  gateUsdThreshold: Number(process.env.GATE_USD_THRESHOLD ?? 10),
  game: {
    feePrintrn: Number(process.env.PRINTRN_GAME_FEE ?? 1000),
    feeRecipientWallet: parseOptionalPublicKey(
      process.env.PRINTRN_GAME_FEE_RECIPIENT_WALLET,
    ) ?? firstPublicKeyFromCsv(process.env.ADMIN_DASHBOARD_WALLETS ?? ""),
  },
  /** v1: mint does not burn $PRINTRN (Solana gas only). Exposed as 0 for clients. */
  burnUsdAmount: 0,
  /** v1: resync does not burn $PRINTRN (Solana gas only). Exposed as 0 for clients. */
  resyncBurnUsdAmount: 0,
  resyncCron: {
    enabled: (process.env.RESYNC_CRON_ENABLED ?? "false").toLowerCase() === "true",
    intervalMs: Number(process.env.RESYNC_CRON_INTERVAL_MS ?? 6 * 60 * 60 * 1000),
  },

  stakingIndexer: {
    enabled:
      (process.env.STAKING_INDEXER_ENABLED ?? "true").toLowerCase() === "true",
    intervalMs: Number(
      process.env.STAKING_INDEXER_INTERVAL_MS ?? 5 * 60 * 1000,
    ),
    liveIntervalMs: Number(
      process.env.STAKING_INDEXER_LIVE_INTERVAL_MS ?? 6 * 60 * 60 * 1000,
    ),
    pageDelayMs: Number(process.env.STAKING_INDEXER_PAGE_DELAY_MS ?? 600),
    batchSize: Number(process.env.STAKING_INDEXER_BATCH_SIZE ?? 10),
    sigPageSize: Number(process.env.STAKING_INDEXER_SIG_PAGE_SIZE ?? 1000),
    lookbackDays: Number(process.env.STAKING_INDEXER_LOOKBACK_DAYS ?? 14),
    initialBackfillSigs: Number(
      process.env.STAKING_INDEXER_INITIAL_BACKFILL_SIGS ?? 0,
    ),
  },

  adminToken: process.env.ADMIN_TOKEN ?? "",
  dbPath: process.env.DB_PATH ?? "./data/printrn.sqlite",

  adminDashboard: {
    /** Comma-separated Solana wallet pubkeys that may open the owner dashboard. */
    allowlistWallets: (() => {
      const raw = process.env.ADMIN_DASHBOARD_WALLETS ?? "";
      const set = new Set<string>();
      for (const part of raw.split(/[, \n\r\t]+/)) {
        const t = part.trim();
        if (!t) continue;
        try {
          set.add(new PublicKey(t).toBase58());
        } catch {
          /* skip invalid entries */
        }
      }
      return set;
    })(),
    /** Optional second factor; empty = wallet signature only. */
    passwordPlain: (process.env.ADMIN_DASHBOARD_PASSWORD ?? "").trim(),
    /** HMAC secret for dashboard cookie; falls back to ADMIN_TOKEN when set. */
    sessionSecret: (
      (process.env.ADMIN_DASHBOARD_SESSION_SECRET ?? "").trim() ||
      (process.env.ADMIN_TOKEN ?? "").trim()
    ),
  },

  /**
   * Periodically re-fetch top leaderboard authors' newest credited tweets; missing
   * posts revoke credit and apply a -1 dishonesty penalty (see db.revokeXMentionByTweetIdAndPenalize).
   */
  xTopTweetVerifier: {
    enabled:
      (process.env.X_TOP_TWEET_VERIFIER_ENABLED ?? "false").toLowerCase() ===
      "true",
    /** When false (default), no periodic verifier — run manually from admin. */
    autoSchedule:
      (process.env.X_TOP_TWEET_VERIFIER_AUTO_SCHEDULE ?? "false").toLowerCase() ===
      "true",
    intervalMs: Math.max(
      60 * 60 * 1000,
      Math.floor(
        Number(process.env.X_TOP_TWEET_VERIFIER_INTERVAL_MS ?? 12 * 60 * 60 * 1000),
      ),
    ),
    topHandles: Math.max(
      1,
      Math.min(25, Math.floor(Number(process.env.X_TOP_TWEET_VERIFY_TOP_HANDLES ?? 3))),
    ),
    tweetsPerHandle: Math.max(
      1,
      Math.min(100, Math.floor(Number(process.env.X_TOP_TWEET_VERIFY_PER_HANDLE ?? 10))),
    ),
  },

  /** Gemini reviews stored shoutouts; flags dubious handles (AI quarantine slot on leaderboard). */
  xAiCuration: {
    autoSchedule:
      (process.env.X_AI_CURATION_AUTO_SCHEDULE ?? "false").toLowerCase() ===
      "true",
    intervalMs: Math.max(
      60 * 60 * 1000,
      Math.floor(
        Number(process.env.X_AI_CURATION_INTERVAL_MS ?? 24 * 60 * 60 * 1000),
      ),
    ),
    maxTweetsPerRun: Math.max(
      20,
      Math.min(
        2000,
        Math.floor(Number(process.env.X_AI_CURATION_MAX_TWEETS ?? 400)),
      ),
    ),
  },

  /**
   * PRINTRN ecosystem X bot:
   * - Helius enhanced transaction webhooks feed live buy alerts.
   * - DexScreener powers prices and 6h gainer recaps.
   * - X posting is dry-run by default so deploys cannot accidentally spam.
   */
  xEcoBot: {
    enabled: (process.env.X_ECO_BOT_ENABLED ?? "false").toLowerCase() === "true",
    dryRun: (process.env.X_ECO_BOT_DRY_RUN ?? "true").toLowerCase() !== "false",
    autoSchedule:
      (process.env.X_ECO_BOT_AUTO_SCHEDULE ?? "false").toLowerCase() === "true",
    tokenConfigPath:
      process.env.X_ECO_BOT_TOKEN_CONFIG ?? "./config/printrn-eco-tokens.json",
    webhookSecret: (process.env.X_ECO_BOT_WEBHOOK_SECRET ?? "").trim(),
    minBuyUsd: Math.max(1, Number(process.env.X_ECO_BOT_MIN_BUY_USD ?? 500)),
    buyCooldownMs: Math.max(
      0,
      Math.floor(Number(process.env.X_ECO_BOT_BUY_COOLDOWN_MS ?? 10 * 60 * 1000)),
    ),
    gainerIntervalMs: Math.max(
      60 * 60 * 1000,
      Math.floor(Number(process.env.X_ECO_BOT_GAINER_INTERVAL_MS ?? 6 * 60 * 60 * 1000)),
    ),
    gainerLimit: Math.max(
      1,
      Math.min(10, Math.floor(Number(process.env.X_ECO_BOT_GAINER_LIMIT ?? 5))),
    ),
    includeUrls:
      (process.env.X_ECO_BOT_INCLUDE_URLS ?? "false").toLowerCase() === "true",
    allowTransferFallback:
      (process.env.X_ECO_BOT_ALLOW_TRANSFER_FALLBACK ?? "false").toLowerCase() ===
      "true",
    redirectUri:
      process.env.X_ECO_BOT_REDIRECT_URI ??
      process.env.X_OAUTH_REDIRECT_URI ??
      `${publicBaseUrl}/api/x/auth/callback`,
    oauthScopes: (
      process.env.X_ECO_BOT_OAUTH_SCOPES ??
      "tweet.write tweet.read users.read offline.access"
    )
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean),
    xAccessToken: normalizeBearerToken(
      process.env.X_ECO_BOT_X_ACCESS_TOKEN ??
        process.env.X_ACCESS_TOKEN ??
        process.env.X_POST_ACCESS_TOKEN ??
        "",
    ),
    xAccessTokenSecret: normalizeBearerToken(
      process.env.X_ECO_BOT_X_ACCESS_TOKEN_SECRET ??
        process.env.X_ACCESS_TOKEN_SECRET ??
        process.env.X_POST_ACCESS_TOKEN_SECRET ??
        "",
    ),
    xConsumerKey: normalizeBearerToken(
      process.env.X_ECO_BOT_CONSUMER_KEY ??
        process.env.X_CONSUMER_KEY ??
        process.env.X_API_KEY ??
        "",
    ),
    xConsumerSecret: normalizeBearerToken(
      process.env.X_ECO_BOT_CONSUMER_SECRET ??
        process.env.X_CONSUMER_SECRET ??
        process.env.X_API_SECRET ??
        "",
    ),
  },

  /**
   * When set (e.g. https://printrn.online), GET /api/staking/leaderboard proxies
   * to that origin so local dev shows live stakers without a local staking DB/indexer.
   */
  stakingLeaderboardUpstream: (
    process.env.STAKING_LEADERBOARD_UPSTREAM ?? ""
  )
    .trim()
    .replace(/\/$/, ""),

  xMentionIndexer: {
    /** Off unless bearer token is set and this is not "false". */
    enabled: parseXMentionIndexerEnabled(),
    intervalMs: Number(
      process.env.X_MENTION_INDEXER_INTERVAL_MS ?? 60 * 60 * 1000,
    ),
    bearerToken: normalizeBearerToken(process.env.X_BEARER_TOKEN ?? ""),
    apiKey: normalizeBearerToken(process.env.X_API_KEY ?? ""),
    apiSecret: normalizeBearerToken(process.env.X_API_SECRET ?? ""),
    searchQuery:
      (process.env.X_MENTION_SEARCH_QUERY ?? "").trim() ||
      "($PRINTRN OR @printrintrn OR @printrnintrn) -is:retweet",
    maxPagesPerRun: Math.max(
      1,
      Math.min(50, Math.floor(Number(process.env.X_MENTION_INDEXER_MAX_PAGES ?? 10))),
    ),
    runOnStartup:
      (process.env.X_MENTION_INDEXER_STARTUP ?? "false").toLowerCase() === "true",
    /**
     * When false (default), no timer or startup sweep — run Recent Search only via
     * POST /api/admin-dash/x-mention-indexer/run (or admin token indexer run).
     */
    autoSchedule:
      (process.env.X_MENTION_INDEXER_AUTO_SCHEDULE ?? "false").toLowerCase() ===
      "true",
    /** Skip crediting authors below these public_metrics thresholds (Recent Search + /2/users). */
    minAuthorTweetCount: Math.max(
      0,
      Math.floor(Number(process.env.X_MENTION_MIN_AUTHOR_TWEETS ?? 5)),
    ),
    minAuthorFollowers: Math.max(
      0,
      Math.floor(Number(process.env.X_MENTION_MIN_AUTHOR_FOLLOWERS ?? 21)),
    ),
    /**
     * When true, only authors present in `x_follower_ids` (synced from
     * X_MENTION_FOLLOW_TARGET_USERNAME followers) are scored. Does not narrow
     * Recent Search itself; it skips non-followers before `/2/users` metrics.
     */
    requireAuthorFollowsTarget:
      (process.env.X_MENTION_REQUIRE_AUTHOR_FOLLOWS ?? "false").toLowerCase() ===
      "true",
    followTargetUsername: (
      process.env.X_MENTION_FOLLOW_TARGET_USERNAME ?? "printrintrn"
    )
      .trim()
      .replace(/^@+/, "")
      .toLowerCase() || "printrintrn",
    /** Followers API pages per indexer sweep (rate limits are tight; default 1). */
    followersPagesPerRun: Math.max(
      0,
      Math.min(15, Math.floor(Number(process.env.X_MENTION_FOLLOWERS_PAGES_PER_RUN ?? 1))),
    ),
    followersMaxResults: Math.max(
      10,
      Math.min(1000, Math.floor(Number(process.env.X_MENTION_FOLLOWERS_MAX_RESULTS ?? 500))),
    ),
  },

  xAuth: {
    clientId: normalizeBearerToken(
      process.env.X_OAUTH_CLIENT_ID ?? process.env.X_CLIENT_ID ?? "",
    ),
    clientSecret: normalizeBearerToken(
      process.env.X_OAUTH_CLIENT_SECRET ?? process.env.X_CLIENT_SECRET ?? "",
    ),
    redirectUri:
      process.env.X_OAUTH_REDIRECT_URI ??
      `${publicBaseUrl}/api/x/auth/callback`,
    scopes: (process.env.X_OAUTH_SCOPES ?? "users.read tweet.read")
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean),
    sessionSecret: (
      (process.env.X_AUTH_SESSION_SECRET ?? "").trim() ||
      (process.env.ADMIN_DASHBOARD_SESSION_SECRET ?? "").trim() ||
      (process.env.ADMIN_TOKEN ?? "").trim()
    ),
    successPath: process.env.X_AUTH_SUCCESS_PATH ?? "/game.html",
  },

  storage: {
    provider: parseStorageProvider(process.env.STORAGE_PROVIDER),
    irysNetwork:
      (process.env.IRYS_NETWORK ?? "mainnet").toLowerCase() === "devnet"
        ? "devnet"
        : "mainnet",
    irysNode:
      process.env.IRYS_NODE ??
      (process.env.IRYS_NETWORK?.toLowerCase() === "devnet"
        ? "https://devnet.irys.xyz"
        : "https://uploader.irys.xyz"),
    irysRpc:
      process.env.IRYS_RPC_URL ??
      (process.env.IRYS_NETWORK?.toLowerCase() === "devnet"
        ? "https://api.devnet.solana.com"
        : "https://api.mainnet-beta.solana.com"),
    gateway: process.env.IRYS_GATEWAY ?? "https://gateway.irys.xyz",

    pinataJwt: process.env.PINATA_JWT ?? "",
    pinataGateway:
      process.env.PINATA_GATEWAY?.replace(/\/$/, "") ??
      "https://gateway.pinata.cloud",
    pinataUploadBase: "https://uploads.pinata.cloud",
    pinataGroupId: process.env.PINATA_GROUP_ID ?? "",
    pinataNetwork:
      (process.env.PINATA_NETWORK ?? "public").toLowerCase() === "private"
        ? "private"
        : "public",
  },
};

function parseStorageProvider(
  raw: string | undefined,
): "local" | "arweave" | "pinata" {
  const v = (raw ?? "local").toLowerCase();
  if (v === "arweave") return "arweave";
  if (v === "pinata" || v === "ipfs") return "pinata";
  return "local";
}

function parseOptionalPublicKey(raw: string | undefined): PublicKey | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    return new PublicKey(value);
  } catch {
    return null;
  }
}

function firstPublicKeyFromCsv(raw: string): PublicKey | null {
  for (const part of raw.split(/[, \n\r\t]+/)) {
    const value = part.trim();
    if (!value) continue;
    const pubkey = parseOptionalPublicKey(value);
    if (pubkey) return pubkey;
  }
  return null;
}

function loadKeypair(secret: string): Keypair {
  const trimmed = secret.trim();
  if (trimmed.startsWith("[")) {
    const arr = JSON.parse(trimmed) as number[];
    return Keypair.fromSecretKey(Uint8Array.from(arr));
  }
  return Keypair.fromSecretKey(bs58.decode(trimmed));
}

function loadOptionalKeypairFromEnv(names: string[]): Keypair | null {
  for (const name of names) {
    const value = process.env[name]?.trim();
    if (!value) continue;

    if (name.endsWith("_PATH")) {
      return loadKeypair(fs.readFileSync(value, "utf8"));
    }
    return loadKeypair(value);
  }
  return null;
}

function collectionMintPublicKey(): PublicKey | null {
  const keypair = loadOptionalKeypairFromEnv([
    "NFT_COLLECTION_MINT_SECRET_KEY",
    "NFT_COLLECTION_MINT_KEYPAIR_PATH",
  ]);
  if (keypair) return keypair.publicKey;

  return process.env.NFT_COLLECTION_MINT
    ? new PublicKey(process.env.NFT_COLLECTION_MINT)
    : null;
}

export function rpcUrl(network: "mainnet-beta" | "devnet" | string): string {
  if (network === "devnet") {
    return `https://devnet.helius-rpc.com/?api-key=${env.helius.apiKey}`;
  }
  return `https://mainnet.helius-rpc.com/?api-key=${env.helius.apiKey}`;
}
