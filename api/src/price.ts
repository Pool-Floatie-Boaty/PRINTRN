import { env } from "./env.js";

interface CachedPrice {
  usd: number;
  source: string;
  fetchedAt: number;
}

let cache: CachedPrice | null = null;
const TTL_MS = 30_000;

export async function getPrintrnPriceUsd(): Promise<CachedPrice> {
  const now = Date.now();
  if (cache && now - cache.fetchedAt < TTL_MS) {
    return cache;
  }

  const mint = env.printrn.mint.toBase58();
  const url = `https://api.dexscreener.com/latest/dex/tokens/${mint}`;

  const res = await fetch(url, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`DexScreener ${res.status}: ${res.statusText}`);
  }

  const payload = (await res.json()) as DexScreenerResponse;
  const pair = pickBestPair(payload.pairs);
  if (!pair) {
    throw new Error("DexScreener returned no pairs for PRINTRN mint");
  }

  const usd = Number(pair.priceUsd);
  if (!Number.isFinite(usd) || usd <= 0) {
    throw new Error(`Invalid PRINTRN price: ${pair.priceUsd}`);
  }

  cache = {
    usd,
    source: `${pair.dexId}:${pair.pairAddress.slice(0, 8)}`,
    fetchedAt: now,
  };
  return cache;
}

function pickBestPair(pairs: DexScreenerResponse["pairs"]): DexScreenerPair | null {
  if (!pairs || pairs.length === 0) return null;
  return [...pairs].sort(
    (a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0),
  )[0];
}

interface DexScreenerResponse {
  pairs: DexScreenerPair[] | null;
}

interface DexScreenerPair {
  dexId: string;
  pairAddress: string;
  priceUsd: string;
  liquidity?: { usd?: number };
}
