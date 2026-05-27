import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { env } from "./env.js";
import {
  getIndexerState,
  getRuntimeConfigValue,
  setIndexerState,
  setRuntimeConfigValue,
} from "./db.js";

const STATE_LAST_GAINERS = "x_eco_bot:last_gainers_run";
const STATE_LAST_WEBHOOK = "x_eco_bot:last_webhook";
const RUNTIME_OAUTH_TOKEN = "x_eco_bot_oauth_token";
const RUNTIME_MIN_BUY_USD = "x_eco_bot_min_buy_usd";
const DEX_TTL_MS = 45_000;
const X_TWEET_URL = "https://api.x.com/2/tweets";
const X_AUTHORIZE_URL = "https://x.com/i/oauth2/authorize";
const X_TOKEN_URL = "https://api.x.com/2/oauth2/token";

let timer: NodeJS.Timeout | null = null;
let started = false;
let stopRequested = false;
let gainerRunning = false;

interface EcoTokenConfigFile {
  tokens?: EcoToken[];
}

export interface EcoToken {
  symbol: string;
  name?: string;
  mint: string;
  chainId?: string;
  cashtag?: string;
  xHandle?: string;
  pairUrl?: string;
  poolAccounts?: string[];
}

interface DexPair {
  chainId?: string;
  url?: string;
  pairAddress?: string;
  baseToken?: { address?: string; symbol?: string; name?: string };
  quoteToken?: { address?: string; symbol?: string; name?: string };
  priceUsd?: string;
  priceChange?: { m5?: number; h1?: number; h6?: number; h24?: number };
  volume?: { m5?: number; h1?: number; h6?: number; h24?: number };
  liquidity?: { usd?: number };
  marketCap?: number;
  fdv?: number;
  info?: {
    websites?: Array<{ url?: string; label?: string }>;
    socials?: Array<{ url?: string; type?: string }>;
  };
}

interface TokenMarket {
  token: EcoToken;
  pair: DexPair | null;
  priceUsd: number | null;
  change6h: number | null;
  change24h: number | null;
  volume6h: number | null;
  marketCap: number | null;
  xHandle: string | null;
  url: string | null;
}

interface HeliusTokenTransfer {
  mint?: string;
  tokenAmount?: number | string;
  fromUserAccount?: string;
  toUserAccount?: string;
}

interface HeliusEnhancedTx {
  signature?: string;
  type?: string;
  description?: string;
  timestamp?: number;
  tokenTransfers?: HeliusTokenTransfer[];
  transaction?: { signatures?: string[] };
}

interface HeliusWebhook {
  webhookID?: string;
  webhookURL?: string;
  transactionTypes?: string[];
  accountAddresses?: string[];
  webhookType?: string;
  active?: boolean;
}

interface BuyEvent {
  signature: string;
  token: EcoToken;
  buyer: string;
  tokenAmount: number;
  usdAmount: number;
  market: TokenMarket;
}

interface StoredXToken {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  scope?: string;
  updatedAt: number;
}

interface XTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  token_type?: string;
}

const marketCache = new Map<string, { fetchedAt: number; market: TokenMarket }>();

export function xEcoBotStatus(): {
  enabled: boolean;
  dryRun: boolean;
  autoSchedule: boolean;
  tokenCount: number;
  tokenConfigPath: string;
  redirectUri: string;
  oauthScopes: string[];
  minBuyUsd: number;
  gainerIntervalMs: number;
  lastGainersRunMs: number | null;
  lastWebhookMs: number | null;
  canPostToX: boolean;
  hasStoredXToken: boolean;
  hasOAuth1PostingCreds: boolean;
} {
  const tokens = loadEcoTokens();
  const lastGainers = getIndexerState(STATE_LAST_GAINERS);
  const lastWebhook = getIndexerState(STATE_LAST_WEBHOOK);
  return {
    enabled: env.xEcoBot.enabled,
    dryRun: env.xEcoBot.dryRun,
    autoSchedule: env.xEcoBot.autoSchedule,
    tokenCount: tokens.length,
    tokenConfigPath: env.xEcoBot.tokenConfigPath,
    redirectUri: env.xEcoBot.redirectUri,
    oauthScopes: env.xEcoBot.oauthScopes,
    minBuyUsd: effectiveMinBuyUsd(),
    gainerIntervalMs: env.xEcoBot.gainerIntervalMs,
    lastGainersRunMs: lastGainers ? Number(lastGainers) : null,
    lastWebhookMs: lastWebhook ? Number(lastWebhook) : null,
    canPostToX: canPostToX(),
    hasStoredXToken: Boolean(loadStoredXToken()),
    hasOAuth1PostingCreds: hasOAuth1PostingCreds(),
  };
}

export function updateXEcoBotSettings(input: { minBuyUsd?: number }): {
  status: ReturnType<typeof xEcoBotStatus>;
} {
  if (input.minBuyUsd !== undefined) {
    const n = Number(input.minBuyUsd);
    if (!Number.isFinite(n) || n < 1 || n > 1_000_000) {
      throw new Error("minBuyUsd must be between 1 and 1000000");
    }
    setRuntimeConfigValue(RUNTIME_MIN_BUY_USD, String(Math.floor(n)));
  }
  return { status: xEcoBotStatus() };
}

export function listXEcoBotTokens(): EcoToken[] {
  return loadEcoTokens();
}

export function upsertXEcoBotToken(input: {
  symbol: string;
  name?: string;
  mint: string;
  chainId?: string;
  cashtag?: string;
  xHandle?: string;
  pairUrl?: string;
  poolAccounts?: string[];
}): EcoToken[] {
  const nextToken = normalizeEcoToken(input);
  const tokens = loadEcoTokens().filter(
    (t) => t.mint.toLowerCase() !== nextToken.mint.toLowerCase(),
  );
  tokens.push(nextToken);
  writeEcoTokenConfig(tokens);
  marketCache.delete(nextToken.mint);
  return loadEcoTokens();
}

export function removeXEcoBotToken(mint: string): EcoToken[] {
  const cleanMint = normalizeMint(mint);
  const tokens = loadEcoTokens().filter(
    (t) => t.mint.toLowerCase() !== cleanMint.toLowerCase(),
  );
  writeEcoTokenConfig(tokens);
  marketCache.delete(cleanMint);
  return loadEcoTokens();
}

export async function syncXEcoBotHeliusWebhook(): Promise<{
  ok: boolean;
  action: "created" | "updated";
  webhookId: string | null;
  accountCount: number;
  webhookUrl: string;
}> {
  if (!env.xEcoBot.enabled) {
    throw new Error("X eco bot disabled");
  }
  if (!env.helius.apiKey) {
    throw new Error("HELIUS_API_KEY missing");
  }
  if (!env.xEcoBot.webhookSecret) {
    throw new Error("X_ECO_BOT_WEBHOOK_SECRET missing");
  }
  const accountAddresses = heliusWebhookAccounts();
  if (accountAddresses.length === 0) {
    throw new Error("No token mints or pool accounts configured");
  }
  const webhookUrl = `${env.publicBaseUrl}/api/webhooks/x-eco-bot/helius`;
  const base = `https://api-mainnet.helius-rpc.com/v0/webhooks`;
  const listUrl = `${base}?api-key=${encodeURIComponent(env.helius.apiKey)}`;
  const existing = await heliusRequest<HeliusWebhook[]>(listUrl, "GET");
  const match = existing.find((w) => w.webhookURL === webhookUrl);
  const body = {
    webhookURL: webhookUrl,
    transactionTypes: ["ANY"],
    accountAddresses,
    webhookType: "enhanced",
    authHeader: env.xEcoBot.webhookSecret,
    txnStatus: "success",
  };
  if (match?.webhookID) {
    const updated = await heliusRequest<HeliusWebhook>(
      `${base}/${encodeURIComponent(match.webhookID)}?api-key=${encodeURIComponent(env.helius.apiKey)}`,
      "PUT",
      body,
    );
    return {
      ok: true,
      action: "updated",
      webhookId: updated.webhookID ?? match.webhookID,
      accountCount: accountAddresses.length,
      webhookUrl,
    };
  }
  const created = await heliusRequest<HeliusWebhook>(listUrl, "POST", body);
  return {
    ok: true,
    action: "created",
    webhookId: created.webhookID ?? null,
    accountCount: accountAddresses.length,
    webhookUrl,
  };
}

export function createXEcoBotAuthStart(): { url: string } {
  if (!env.xAuth.clientId) {
    throw new Error("X OAuth client id missing; set X_OAUTH_CLIENT_ID or X_CLIENT_ID");
  }
  if (!secret()) {
    throw new Error("Missing ADMIN_TOKEN or X auth secret for OAuth state signing");
  }
  const verifier = randomToken(64);
  const challenge = base64url(
    crypto.createHash("sha256").update(verifier).digest(),
  );
  const state = `eco.${signJson({
    verifier,
    nonce: randomToken(16),
    exp: Date.now() + 10 * 60 * 1000,
  })}`;
  const params = new URLSearchParams({
    response_type: "code",
    client_id: env.xAuth.clientId,
    redirect_uri: env.xEcoBot.redirectUri,
    scope: env.xEcoBot.oauthScopes.join(" "),
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  return { url: `${X_AUTHORIZE_URL}?${params.toString()}` };
}

export async function completeXEcoBotAuthCallback(input: {
  code: string;
  state: string;
}): Promise<{ ok: true; scopes: string[]; expiresAt: number }> {
  const stateToken = input.state.startsWith("eco.")
    ? input.state.slice("eco.".length)
    : input.state;
  const parsed = verifyJson<{ verifier?: string; exp?: number }>(stateToken);
  if (!parsed?.verifier || !parsed.exp || Date.now() > parsed.exp) {
    throw new Error("Invalid or expired X eco bot OAuth state");
  }
  const token = await exchangeCodeForXToken(input.code, parsed.verifier);
  const stored = storeXTokenResponse(token);
  return {
    ok: true,
    scopes: stored.scope?.split(/\s+/).filter(Boolean) ?? [],
    expiresAt: stored.expiresAt,
  };
}

export function verifyXEcoBotWebhookSecret(input: string | undefined): boolean {
  if (!env.xEcoBot.webhookSecret) return env.xEcoBot.dryRun;
  const got = Buffer.from(String(input ?? ""));
  const expected = Buffer.from(env.xEcoBot.webhookSecret);
  return got.length === expected.length && crypto.timingSafeEqual(got, expected);
}

export async function processHeliusEcoWebhook(payload: unknown): Promise<{
  ok: boolean;
  received: number;
  candidateBuys: number;
  posted: number;
  dryRun: boolean;
  skipped: string[];
}> {
  if (!env.xEcoBot.enabled) {
    return {
      ok: false,
      received: 0,
      candidateBuys: 0,
      posted: 0,
      dryRun: env.xEcoBot.dryRun,
      skipped: ["X eco bot disabled; set X_ECO_BOT_ENABLED=true"],
    };
  }
  const txs = normalizeWebhookPayload(payload);
  const tokens = loadEcoTokens();
  if (tokens.length === 0) {
    return {
      ok: false,
      received: txs.length,
      candidateBuys: 0,
      posted: 0,
      dryRun: env.xEcoBot.dryRun,
      skipped: [`no tokens in ${env.xEcoBot.tokenConfigPath}`],
    };
  }

  let candidateBuys = 0;
  let posted = 0;
  const skipped: string[] = [];
  for (const tx of txs) {
    const buys = await extractBuyEvents(tx, tokens);
    candidateBuys += buys.length;
    for (const buy of buys) {
      const dedupeKey = `x_eco_bot:buy:${buy.signature}:${buy.token.mint}`;
      if (getIndexerState(dedupeKey)) {
        skipped.push(`duplicate ${buy.signature.slice(0, 10)} ${buy.token.symbol}`);
        continue;
      }
      const minBuyUsd = effectiveMinBuyUsd();
      if (buy.usdAmount < minBuyUsd) {
        skipped.push(
          `${buy.token.symbol} buy ${formatUsd(buy.usdAmount)} below threshold`,
        );
        continue;
      }
      const text = buildBuyPost(buy);
      const result = await postTweet(text);
      setIndexerState(dedupeKey, String(Date.now()));
      if (result.posted || result.dryRun) posted += 1;
    }
  }
  setIndexerState(STATE_LAST_WEBHOOK, String(Date.now()));
  return {
    ok: true,
    received: txs.length,
    candidateBuys,
    posted,
    dryRun: env.xEcoBot.dryRun,
    skipped: skipped.slice(0, 20),
  };
}

export async function runXEcoGainersOnce(): Promise<{
  ok: boolean;
  posted: boolean;
  dryRun: boolean;
  tokensConsidered: number;
  error?: string;
  text?: string;
}> {
  if (!env.xEcoBot.enabled) {
    return {
      ok: false,
      posted: false,
      dryRun: env.xEcoBot.dryRun,
      tokensConsidered: 0,
      error: "X eco bot disabled; set X_ECO_BOT_ENABLED=true",
    };
  }
  if (gainerRunning) {
    return {
      ok: false,
      posted: false,
      dryRun: env.xEcoBot.dryRun,
      tokensConsidered: 0,
      error: "already running",
    };
  }
  gainerRunning = true;
  try {
    const tokens = loadEcoTokens();
    if (tokens.length === 0) {
      return {
        ok: false,
        posted: false,
        dryRun: env.xEcoBot.dryRun,
        tokensConsidered: 0,
        error: `no tokens in ${env.xEcoBot.tokenConfigPath}`,
      };
    }
    const markets = await Promise.all(tokens.map((t) => fetchTokenMarket(t)));
    const ranked = markets
      .filter((m) => typeof m.change6h === "number")
      .sort((a, b) => (b.change6h ?? -Infinity) - (a.change6h ?? -Infinity))
      .slice(0, env.xEcoBot.gainerLimit);
    if (ranked.length === 0) {
      return {
        ok: false,
        posted: false,
        dryRun: env.xEcoBot.dryRun,
        tokensConsidered: markets.length,
        error: "no DexScreener 6h change data for configured tokens",
      };
    }
    const text = buildGainersPost(ranked);
    const result = await postTweet(text);
    setIndexerState(STATE_LAST_GAINERS, String(Date.now()));
    return {
      ok: true,
      posted: result.posted || result.dryRun,
      dryRun: result.dryRun,
      tokensConsidered: markets.length,
      text,
    };
  } catch (e) {
    return {
      ok: false,
      posted: false,
      dryRun: env.xEcoBot.dryRun,
      tokensConsidered: 0,
      error: e instanceof Error ? e.message : String(e),
    };
  } finally {
    gainerRunning = false;
  }
}

export function startXEcoBot(): void {
  if (!env.xEcoBot.enabled) {
    console.log("[x-eco-bot] disabled (set X_ECO_BOT_ENABLED=true)");
    return;
  }
  const tokens = loadEcoTokens();
  if (tokens.length === 0) {
    console.log(`[x-eco-bot] disabled (no tokens in ${env.xEcoBot.tokenConfigPath})`);
    return;
  }
  console.log(
    `[x-eco-bot] ready tokens=${tokens.length} dryRun=${env.xEcoBot.dryRun} minBuy=${formatUsd(effectiveMinBuyUsd())}`,
  );
  // Keep the Helius delivery side aligned with the current token config on every boot.
  void syncXEcoBotHeliusWebhook()
    .then((result) => {
      console.log(
        `[x-eco-bot] helius webhook ${result.action} accounts=${result.accountCount}`,
      );
    })
    .catch((err) => {
      console.warn("[x-eco-bot] helius webhook sync failed:", err);
    });
  if (!env.xEcoBot.autoSchedule) {
    console.log(
      "[x-eco-bot] gainer schedule off (default). Set X_ECO_BOT_AUTO_SCHEDULE=true for periodic posts.",
    );
    return;
  }
  if (started) return;
  started = true;
  timer = setTimeout(() => {
    void tickGainers();
  }, 60_000);
}

export function stopXEcoBot(): void {
  stopRequested = true;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}

function loadEcoTokens(): EcoToken[] {
  const fullPath = path.resolve(process.cwd(), env.xEcoBot.tokenConfigPath);
  if (!fs.existsSync(fullPath)) return [defaultPrintrnToken()];
  let parsed: EcoTokenConfigFile;
  try {
    parsed = JSON.parse(fs.readFileSync(fullPath, "utf8")) as EcoTokenConfigFile;
  } catch (e) {
    console.warn(`[x-eco-bot] invalid token config ${fullPath}:`, e);
    return [];
  }
  const out: EcoToken[] = [];
  const seen = new Set<string>();
  for (const row of parsed.tokens ?? []) {
    try {
      const token = normalizeEcoToken(row);
      const key = token.mint.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(token);
    } catch {
      /* skip invalid config rows */
    }
  }
  return out.length > 0 ? out : [defaultPrintrnToken()];
}

function writeEcoTokenConfig(tokens: EcoToken[]): void {
  const fullPath = path.resolve(process.cwd(), env.xEcoBot.tokenConfigPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  const normalized: EcoToken[] = [];
  const seen = new Set<string>();
  for (const row of tokens) {
    const token = normalizeEcoToken(row);
    const key = token.mint.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(token);
  }
  fs.writeFileSync(
    fullPath,
    `${JSON.stringify({ tokens: normalized }, null, 2)}\n`,
    "utf8",
  );
}

function normalizeEcoToken(input: {
  symbol?: string;
  name?: string;
  mint?: string;
  chainId?: string;
  cashtag?: string;
  xHandle?: string;
  pairUrl?: string;
  poolAccounts?: string[];
}): EcoToken {
  const symbol = String(input.symbol ?? "")
    .trim()
    .replace(/^\$+/, "")
    .replace(/[^A-Za-z0-9_]/g, "")
    .slice(0, 16);
  if (!symbol) throw new Error("symbol required");
  const mint = normalizeMint(input.mint ?? "");
  const chainId = String(input.chainId ?? "solana")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 32) || "solana";
  const cashtagRaw = String(input.cashtag ?? `$${symbol}`).trim();
  const cashtag = cashtagRaw.startsWith("$")
    ? cashtagRaw.slice(0, 24)
    : `$${cashtagRaw.replace(/^\$+/, "").slice(0, 23)}`;
  const xHandleRaw = String(input.xHandle ?? "").trim().replace(/^@+/, "");
  const xHandle =
    xHandleRaw && /^[A-Za-z0-9_]{1,15}$/.test(xHandleRaw) ? xHandleRaw : undefined;
  const pairUrlRaw = String(input.pairUrl ?? "").trim();
  const pairUrl =
    pairUrlRaw && /^https?:\/\//i.test(pairUrlRaw) ? pairUrlRaw.slice(0, 300) : undefined;
  const poolAccounts = Array.isArray(input.poolAccounts)
    ? input.poolAccounts
        .map((p) => String(p).trim())
        .filter((p) => /^[1-9A-HJ-NP-Za-km-z]{32,64}$/.test(p))
    : undefined;
  return {
    symbol,
    name: input.name?.trim() ? input.name.trim().slice(0, 80) : undefined,
    mint,
    chainId,
    cashtag,
    xHandle,
    pairUrl,
    poolAccounts: poolAccounts?.length ? poolAccounts : undefined,
  };
}

function normalizeMint(value: string): string {
  const mint = String(value ?? "").trim();
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,64}$/.test(mint)) {
    throw new Error("valid Solana token mint required");
  }
  return mint;
}

function defaultPrintrnToken(): EcoToken {
  return {
    symbol: "PRINTRN",
    name: "PRINTRN",
    mint: env.printrn.mint.toBase58(),
    chainId: "solana",
    cashtag: "$PRINTRN",
  };
}

function heliusWebhookAccounts(): string[] {
  const out = new Set<string>();
  for (const token of loadEcoTokens()) {
    out.add(token.mint);
    for (const pool of token.poolAccounts ?? []) {
      out.add(pool);
    }
  }
  return [...out];
}

async function heliusRequest<T>(
  url: string,
  method: "GET" | "POST" | "PUT",
  body?: unknown,
): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Helius ${method} failed (${res.status}): ${text.slice(0, 600)}`);
  }
  return JSON.parse(text) as T;
}

function effectiveMinBuyUsd(): number {
  const raw = getRuntimeConfigValue(RUNTIME_MIN_BUY_USD);
  const n = raw == null ? NaN : Number(raw);
  if (Number.isFinite(n) && n >= 1 && n <= 1_000_000) {
    return Math.floor(n);
  }
  return env.xEcoBot.minBuyUsd;
}

function normalizeWebhookPayload(payload: unknown): HeliusEnhancedTx[] {
  if (Array.isArray(payload)) return payload as HeliusEnhancedTx[];
  if (payload && typeof payload === "object") {
    const maybe = payload as { transactions?: unknown };
    if (Array.isArray(maybe.transactions)) {
      return maybe.transactions as HeliusEnhancedTx[];
    }
    return [payload as HeliusEnhancedTx];
  }
  return [];
}

async function extractBuyEvents(
  tx: HeliusEnhancedTx,
  tokens: EcoToken[],
): Promise<BuyEvent[]> {
  const signature =
    tx.signature ?? tx.transaction?.signatures?.find((s) => typeof s === "string");
  if (!signature) return [];

  const isSwapLike =
    /swap/i.test(tx.type ?? "") ||
    /swap|bought|buy/i.test(tx.description ?? "");
  if (!isSwapLike && !env.xEcoBot.allowTransferFallback) return [];

  const byMint = new Map(tokens.map((t) => [t.mint, t]));
  const out: BuyEvent[] = [];
  for (const transfer of tx.tokenTransfers ?? []) {
    const mint = transfer.mint?.trim();
    if (!mint) continue;
    const token = byMint.get(mint);
    if (!token) continue;
    const amount = Number(transfer.tokenAmount ?? 0);
    const buyer = transfer.toUserAccount?.trim() ?? "";
    if (!Number.isFinite(amount) || amount <= 0 || !buyer) continue;

    const pools = new Set((token.poolAccounts ?? []).map((p) => p.toLowerCase()));
    if (pools.has(buyer.toLowerCase())) continue;
    if (
      pools.size > 0 &&
      transfer.fromUserAccount &&
      !pools.has(transfer.fromUserAccount.toLowerCase())
    ) {
      continue;
    }

    const market = await fetchTokenMarket(token);
    if (!market.priceUsd) continue;
    out.push({
      signature,
      token,
      buyer,
      tokenAmount: amount,
      usdAmount: amount * market.priceUsd,
      market,
    });
  }
  return out;
}

async function fetchTokenMarket(token: EcoToken): Promise<TokenMarket> {
  const cached = marketCache.get(token.mint);
  if (cached && Date.now() - cached.fetchedAt < DEX_TTL_MS) return cached.market;

  const pair = await fetchBestDexPair(token);
  const priceUsd = numberOrNull(pair?.priceUsd);
  const market: TokenMarket = {
    token,
    pair,
    priceUsd,
    change6h: numberOrNull(pair?.priceChange?.h6),
    change24h: numberOrNull(pair?.priceChange?.h24),
    volume6h: numberOrNull(pair?.volume?.h6),
    marketCap: numberOrNull(pair?.marketCap ?? pair?.fdv),
    xHandle: token.xHandle ?? extractTwitterHandleFromPair(pair),
    url: token.pairUrl ?? pair?.url ?? null,
  };
  marketCache.set(token.mint, { fetchedAt: Date.now(), market });
  return market;
}

async function fetchBestDexPair(token: EcoToken): Promise<DexPair | null> {
  const chain = encodeURIComponent(token.chainId ?? "solana");
  const mint = encodeURIComponent(token.mint);
  const urls = [
    `https://api.dexscreener.com/token-pairs/v1/${chain}/${mint}`,
    `https://api.dexscreener.com/latest/dex/tokens/${mint}`,
  ];
  for (const url of urls) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "printrn-api/x-eco-bot" },
      });
      if (!res.ok) continue;
      const json = (await res.json()) as { pairs?: DexPair[] } | DexPair[];
      const pairs = Array.isArray(json) ? json : json.pairs ?? [];
      const filtered = pairs.filter((p) => {
        const base = p.baseToken?.address?.toLowerCase() === token.mint.toLowerCase();
        const quote = p.quoteToken?.address?.toLowerCase() === token.mint.toLowerCase();
        return base || quote;
      });
      const best = filtered.sort(
        (a, b) => Number(b.liquidity?.usd ?? 0) - Number(a.liquidity?.usd ?? 0),
      )[0];
      if (best) return best;
    } catch (e) {
      console.warn(`[x-eco-bot] DexScreener fetch failed for ${token.symbol}:`, e);
    }
  }
  return null;
}

async function postTweet(text: string): Promise<{ posted: boolean; dryRun: boolean }> {
  const bodyText = fitTweet(text);
  if (env.xEcoBot.dryRun || !canPostToX()) {
    console.log(`[x-eco-bot] dry-run tweet:\n${bodyText}`);
    return { posted: false, dryRun: true };
  }
  const authorization = hasOAuth1PostingCreds()
    ? createOAuth1AuthorizationHeader({
        method: "POST",
        url: X_TWEET_URL,
        consumerKey: env.xEcoBot.xConsumerKey,
        consumerSecret: env.xEcoBot.xConsumerSecret,
        token: env.xEcoBot.xAccessToken,
        tokenSecret: env.xEcoBot.xAccessTokenSecret,
      })
    : `Bearer ${await resolveXPostAccessToken()}`;
  if (!authorization || authorization === "Bearer null") {
    console.log(`[x-eco-bot] dry-run tweet:\n${bodyText}`);
    return { posted: false, dryRun: true };
  }
  const res = await fetch(X_TWEET_URL, {
    method: "POST",
    headers: {
      Authorization: authorization,
      "Content-Type": "application/json",
      "User-Agent": "printrn-api/x-eco-bot",
    },
    body: JSON.stringify({ text: bodyText }),
  });
  const raw = await res.text();
  if (!res.ok) {
    throw new Error(`X create tweet failed (${res.status}): ${raw.slice(0, 400)}`);
  }
  return { posted: true, dryRun: false };
}

function buildBuyPost(buy: BuyEvent): string {
  const lines = [
    "PRINTRN ECO BUYBOT",
    `${buy.token.cashtag ?? `$${buy.token.symbol}`} buy: ${formatUsd(buy.usdAmount)}`,
    `${compactNumber(buy.tokenAmount)} ${buy.token.symbol} to ${shortAddress(buy.buyer)}`,
  ];
  if (buy.market.priceUsd) lines.push(`Price ${formatPrice(buy.market.priceUsd)}`);
  if (buy.market.marketCap) lines.push(`MCAP ${formatUsd(buy.market.marketCap)}`);
  lines.push("The intern heard the printer warming up.");
  if (env.xEcoBot.includeUrls && buy.market.url) lines.push(buy.market.url);
  return lines.join("\n");
}

function buildGainersPost(markets: TokenMarket[]): string {
  const lines = ["PRINTRN eco movers - 6h"];
  markets.forEach((m, i) => {
    const change =
      m.change6h == null ? "n/a" : `${m.change6h >= 0 ? "+" : ""}${m.change6h.toFixed(1)}%`;
    const stats = [
      m.marketCap ? `MCAP ${formatUsd(m.marketCap)}` : null,
      m.volume6h ? `VOL ${formatUsd(m.volume6h)}` : null,
    ].filter(Boolean);
    lines.push(`${i + 1}. ${m.token.symbol} ${change}`);
    if (stats.length > 0) lines.push(`   ${stats.join(" | ")}`);
  });
  const tagLine = buildTagLine(markets);
  pushLineIfFits(lines, tagLine);
  pushLineIfFits(lines, "Intern remains overemployed by the candles.");
  if (env.xEcoBot.includeUrls && markets[0]?.url) pushLineIfFits(lines, markets[0].url);
  return lines.join("\n");
}

function buildTagLine(markets: TokenMarket[]): string {
  const tags = new Set<string>();
  for (const market of markets) {
    if (!market.xHandle) continue;
    tags.add(`@${market.xHandle}`);
    if (tags.size >= 3) break;
  }
  return tags.size > 0 ? `X: ${[...tags].join(" ")}` : "";
}

function pushLineIfFits(lines: string[], line: string | null | undefined): void {
  const clean = String(line ?? "").trim();
  if (!clean) return;
  const next = [...lines, clean].join("\n");
  if (next.length <= 280) lines.push(clean);
}

function extractTwitterHandleFromPair(pair: DexPair | null): string | null {
  for (const social of pair?.info?.socials ?? []) {
    if (social.type !== "twitter") continue;
    const handle = extractTwitterHandleFromUrl(social.url);
    if (handle) return handle;
  }
  return null;
}

function extractTwitterHandleFromUrl(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host !== "x.com" && host !== "www.x.com" && host !== "twitter.com" && host !== "www.twitter.com") {
      return null;
    }
    const first = parsed.pathname.split("/").filter(Boolean)[0] ?? "";
    if (!first || first.toLowerCase() === "i") return null;
    return /^[A-Za-z0-9_]{1,15}$/.test(first) ? first : null;
  } catch {
    return null;
  }
}

async function tickGainers(): Promise<void> {
  if (stopRequested) return;
  try {
    const result = await runXEcoGainersOnce();
    if (!result.ok) console.warn(`[x-eco-bot] gainers failed: ${result.error}`);
  } catch (e) {
    console.warn("[x-eco-bot] gainers tick failed:", e);
  }
  if (stopRequested) return;
  timer = setTimeout(() => {
    void tickGainers();
  }, env.xEcoBot.gainerIntervalMs);
}

function canPostToX(): boolean {
  return Boolean(
    (hasOAuth1PostingCreds() || env.xEcoBot.xAccessToken || loadStoredXToken()) &&
      !env.xEcoBot.dryRun,
  );
}

function hasOAuth1PostingCreds(): boolean {
  return Boolean(
    env.xEcoBot.xConsumerKey &&
      env.xEcoBot.xConsumerSecret &&
      env.xEcoBot.xAccessToken &&
      env.xEcoBot.xAccessTokenSecret,
  );
}

function createOAuth1AuthorizationHeader(input: {
  method: "POST" | "GET";
  url: string;
  consumerKey: string;
  consumerSecret: string;
  token: string;
  tokenSecret: string;
}): string {
  const oauth: Record<string, string> = {
    oauth_consumer_key: input.consumerKey,
    oauth_nonce: randomToken(16).replace(/[^a-zA-Z0-9]/g, ""),
    oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: Math.floor(Date.now() / 1000).toString(),
    oauth_token: input.token,
    oauth_version: "1.0",
  };
  const signatureParams = Object.entries(oauth)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${oauthEncode(k)}=${oauthEncode(v)}`)
    .join("&");
  const baseString = [
    input.method.toUpperCase(),
    oauthEncode(input.url),
    oauthEncode(signatureParams),
  ].join("&");
  const signingKey = `${oauthEncode(input.consumerSecret)}&${oauthEncode(input.tokenSecret)}`;
  oauth.oauth_signature = crypto
    .createHmac("sha1", signingKey)
    .update(baseString)
    .digest("base64");
  return `OAuth ${Object.entries(oauth)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${oauthEncode(k)}="${oauthEncode(v)}"`)
    .join(", ")}`;
}

function oauthEncode(value: string): string {
  return encodeURIComponent(value)
    .replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

async function resolveXPostAccessToken(): Promise<string | null> {
  if (env.xEcoBot.xAccessToken) return env.xEcoBot.xAccessToken;
  const stored = loadStoredXToken();
  if (!stored) return null;
  if (stored.expiresAt > Date.now() + 120_000) return stored.accessToken;
  if (!stored.refreshToken) return null;
  const refreshed = await refreshXToken(stored.refreshToken);
  return refreshed.accessToken;
}

async function exchangeCodeForXToken(
  code: string,
  verifier: string,
): Promise<XTokenResponse> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: env.xEcoBot.redirectUri,
    client_id: env.xAuth.clientId,
    code_verifier: verifier,
  });
  return requestXToken(body);
}

async function refreshXToken(refreshToken: string): Promise<StoredXToken> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: env.xAuth.clientId,
  });
  const token = await requestXToken(body);
  return storeXTokenResponse({
    ...token,
    refresh_token: token.refresh_token ?? refreshToken,
  });
}

async function requestXToken(body: URLSearchParams): Promise<XTokenResponse> {
  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
    "User-Agent": "printrn-api/x-eco-bot",
  };
  if (env.xAuth.clientSecret) {
    headers.Authorization = `Basic ${Buffer.from(
      `${encodeURIComponent(env.xAuth.clientId)}:${encodeURIComponent(env.xAuth.clientSecret)}`,
      "utf8",
    ).toString("base64")}`;
  }
  const res = await fetch(X_TOKEN_URL, {
    method: "POST",
    headers,
    body,
  });
  const raw = await res.text();
  if (!res.ok) {
    throw new Error(`X OAuth token request failed (${res.status}): ${raw.slice(0, 400)}`);
  }
  return JSON.parse(raw) as XTokenResponse;
}

function storeXTokenResponse(token: XTokenResponse): StoredXToken {
  if (!token.access_token) {
    throw new Error("X OAuth response did not include access_token");
  }
  const stored: StoredXToken = {
    accessToken: token.access_token,
    refreshToken: token.refresh_token,
    expiresAt: Date.now() + Math.max(300, Number(token.expires_in ?? 7200)) * 1000,
    scope: token.scope,
    updatedAt: Date.now(),
  };
  setRuntimeConfigValue(RUNTIME_OAUTH_TOKEN, JSON.stringify(stored));
  return stored;
}

function loadStoredXToken(): StoredXToken | null {
  const raw = getRuntimeConfigValue(RUNTIME_OAUTH_TOKEN);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredXToken;
    if (!parsed.accessToken || !Number.isFinite(parsed.expiresAt)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function numberOrNull(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function formatUsd(value: number): string {
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  return `$${value.toFixed(value >= 100 ? 0 : 2)}`;
}

function formatPrice(value: number): string {
  if (value >= 1) return `$${value.toFixed(2)}`;
  if (value >= 0.01) return `$${value.toFixed(4)}`;
  return `$${value.toPrecision(3)}`;
}

function compactNumber(value: number): string {
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return value.toFixed(value >= 10 ? 0 : 2);
}

function shortAddress(value: string): string {
  if (value.length <= 12) return value;
  return `${value.slice(0, 4)}...${value.slice(-4)}`;
}

function fitTweet(text: string): string {
  if (text.length <= 280) return text;
  return `${text.slice(0, 276).trimEnd()}...`;
}

function randomToken(bytes: number): string {
  return base64url(crypto.randomBytes(bytes));
}

function base64url(buf: Buffer): string {
  return buf.toString("base64url");
}

function secret(): string {
  return (
    env.adminDashboard.sessionSecret ||
    env.adminToken ||
    env.xAuth.sessionSecret ||
    env.xAuth.clientSecret
  );
}

function signJson(value: unknown): string {
  const payload = base64url(Buffer.from(JSON.stringify(value), "utf8"));
  const sig = crypto.createHmac("sha256", secret()).update(payload).digest();
  return `${payload}.${base64url(sig)}`;
}

function verifyJson<T>(token: string): T | null {
  const sec = secret();
  if (!sec) return null;
  const dot = token.indexOf(".");
  if (dot < 1) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = crypto.createHmac("sha256", sec).update(payload).digest();
  let got: Buffer;
  try {
    got = Buffer.from(sig, "base64url");
  } catch {
    return null;
  }
  if (got.length !== expected.length || !crypto.timingSafeEqual(got, expected)) {
    return null;
  }
  try {
    return JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}
