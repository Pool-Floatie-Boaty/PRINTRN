import { env } from "./env.js";
import { getPrintrnPriceUsd } from "./price.js";
import {
  getBurnedByWalletUi,
  getHoldings,
  getPrintrnSupplyUi,
  getStakingVaultBalanceUi,
} from "./solana.js";
import { totalBurnedUi } from "./burns.js";
import { globalMintWatermark } from "./edition.js";

interface StatsCache {
  data: SiteStats;
  fetchedAt: number;
}

const TTL_MS = 30_000;
let cache: StatsCache | null = null;

export interface SiteStats {
  priceUsd: number;
  priceSource: string;
  initialSupply: number;
  currentSupply: number;
  totalBurned: number;
  totalBurnedFromGenerator: number;
  burnedPercent: number;
  generatorBurnedPercent: number;
  stakingVaultBalance: number;
  stakedPercentOfSupply: number;
  gateUsdThreshold: number;
  /** v1: always 0 — no $PRINTRN burn on mint (Solana gas only). */
  burnUsdAmount: number;
  /** max(DB minted rows, max mint_number, tree numMinted) — public "badges printed" tally. */
  badgesPrinted: number;
  badgesPrintedDbCount: number;
  badgesPrintedTree: number;
  creatorWallet: {
    wallet: string;
    stakedPrintrn: number;
    stakedPercentOfSupply: number;
    stakedUsdValue: number;
    burnedPrintrn: number;
    burnedPercentOfSupply: number;
    burnedUsdValue: number;
    fillPercent: number;
  };
  fetchedAt: number;
}

export async function getSiteStats(): Promise<SiteStats> {
  const now = Date.now();
  if (cache && now - cache.fetchedAt < TTL_MS) return cache.data;

  const creatorWallet = env.printrn.creatorWallet.toBase58();
  const [price, supply, vault, ourBurned, wm, creatorHoldings, creatorBurned] = await Promise.all([
    getPrintrnPriceUsd(),
    getPrintrnSupplyUi(),
    getStakingVaultBalanceUi(),
    totalBurnedUi(),
    globalMintWatermark(),
    getHoldings(creatorWallet),
    getBurnedByWalletUi(creatorWallet),
  ]);

  const totalBurned = Math.max(env.printrn.initialSupply - supply, 0);
  const creatorStakedPercent = pct(creatorHoldings.stakedPrintrn, supply);
  const creatorBurnedPrintrn = creatorBurned > 0 ? creatorBurned : totalBurned;
  const creatorBurnedPercent = pct(creatorBurnedPrintrn, env.printrn.initialSupply);
  const data: SiteStats = {
    priceUsd: price.usd,
    priceSource: price.source,
    initialSupply: env.printrn.initialSupply,
    currentSupply: supply,
    totalBurned,
    totalBurnedFromGenerator: ourBurned,
    burnedPercent: pct(totalBurned, env.printrn.initialSupply),
    generatorBurnedPercent: pct(ourBurned, env.printrn.initialSupply),
    stakingVaultBalance: vault,
    stakedPercentOfSupply: pct(vault, supply),
    gateUsdThreshold: env.gateUsdThreshold,
    // v1: always 0 — no $PRINTRN burn on mint (see env.burnUsdAmount).
    burnUsdAmount: env.burnUsdAmount,
    badgesPrinted: wm.watermark,
    badgesPrintedDbCount: wm.dbMintedCount,
    badgesPrintedTree: wm.treeNumMinted,
    creatorWallet: {
      wallet: creatorWallet,
      stakedPrintrn: creatorHoldings.stakedPrintrn,
      stakedPercentOfSupply: creatorStakedPercent,
      stakedUsdValue: creatorHoldings.stakedPrintrn * price.usd,
      burnedPrintrn: creatorBurnedPrintrn,
      burnedPercentOfSupply: creatorBurnedPercent,
      burnedUsdValue: creatorBurnedPrintrn * price.usd,
      fillPercent: creatorStakedPercent,
    },
    fetchedAt: now,
  };

  cache = { data, fetchedAt: now };
  return data;
}

function pct(numerator: number, denominator: number): number {
  if (!denominator) return 0;
  return Math.max(0, Math.min(100, (numerator / denominator) * 100));
}
