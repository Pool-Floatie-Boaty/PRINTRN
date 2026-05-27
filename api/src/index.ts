import { env, rpcUrl } from "./env.js";
import {
  listCompressedBadgeAssetIdsForWallet,
  walletHasOnChainPrintrnBadge,
  fetchDasAsset,
  dasMetadataName,
} from "./heliusWalletCnfts.js";
import express, { type Request, type Response } from "express";
import multer from "multer";
import cors from "cors";
import path from "node:path";
import fs from "node:fs/promises";
import crypto from "node:crypto";
import { createServer } from "node:http";
import { PublicKey } from "@solana/web3.js";
import {
  callPrintrn,
  resolveHatBuffer,
  generateBadgeTitle,
  pickFallbackTitle,
} from "./gemini.js";
import { getSiteStats } from "./stats.js";
import { getPrintrnPriceUsd } from "./price.js";
import {
  buildBurnTransaction,
  buildPrintrnTransferTransaction,
  getHoldings,
  getPrintrnSupplyUi,
  submitAndConfirmBurn,
  submitAndConfirmPrintrnTransfer,
} from "./solana.js";
import { issueNonce, verifyWalletSignInPayload, type WalletSignInPayload } from "./auth.js";
import {
  mintCompressedNft,
  updateCompressedNft,
  buildMintCompressedNftSerializedForUserFeePayer,
  confirmUserPaidMintFromChain,
  submitUserSignedMintTransaction,
} from "./mint.js";
import { globalMintWatermark, nextGlobalMintNumber } from "./edition.js";
import { appendBurn, totalBurnedByWalletUi } from "./burns.js";
import { getStorageProvider } from "./storage.js";
import { uploadNftMetadata } from "./nftMetadata.js";
import {
  badgeDisplayName,
  badgeDescriptionMint,
  badgeDescriptionResync,
  parseBadgeEditionFromMetadataName,
} from "./nftBranding.js";
import {
  recordGenerated,
  recordBurnConfirmed,
  recordPinned,
  recordMinted,
  recordResync,
  recordError,
  findById,
  findMintedByAssetId,
  ensureMintedStubForChainBadge,
  listForWallet,
  findOrphans,
  findMintedByWallet,
  hasMintedBadgeForWallet,
  findConflictingMintedBadge,
  getTopStakers,
  getStakingTotals,
  countXFollowerIds,
  getXMentionLeaderboard,
  getXMentionLeaderboardStats,
  listApprovedMentionsForFeed,
  listApprovedMentionsForFeedByHandle,
  getRuntimeConfigValue,
  insertXMentionEntry,
  moderateXMentionByTweetId,
  listRuntimeConfigKeys,
  setRuntimeConfigValue,
  setXParticipantDisqualified,
  clearParticipantAiQuarantine,
  listAiQuarantineParticipants,
} from "./db.js";
import {
  buildBadgeTraits,
  buildPlaceholderTraits,
  burnStatusForPercent,
  formatDepartmentScoreLabel,
  renderBadgePng,
} from "./badge.js";
import type { BadgeTraits } from "./badge.js";
import {
  startStakingIndexer,
  processForwardOnce as runStakingIndexerOnce,
  indexerStatus,
} from "./stakingIndexer.js";
import {
  startXMentionIndexer,
  runXMentionIndexOnce,
  xMentionIndexerStatus,
  xMentionIndexerAuthMode,
  getEffectiveXMentionIndexerConfig,
} from "./xMentionIndexer.js";
import {
  startXTopTweetVerifier,
  runXTopTweetVerifyOnce,
  xTopTweetVerifierStatus,
} from "./xTopTweetVerifier.js";
import {
  runXAiCurationOnce,
  startXAiCuration,
  xAiCurationStatus,
} from "./xAiCuration.js";
import {
  completeXEcoBotAuthCallback,
  createXEcoBotAuthStart,
  listXEcoBotTokens,
  processHeliusEcoWebhook,
  removeXEcoBotToken,
  runXEcoGainersOnce,
  startXEcoBot,
  syncXEcoBotHeliusWebhook,
  upsertXEcoBotToken,
  updateXEcoBotSettings,
  verifyXEcoBotWebhookSecret,
  xEcoBotStatus,
} from "./xEcoBot.js";
import {
  adminDashboardCookieName,
  adminDashboardSessionSecretConfigured,
  clearAdminDashboardCookie,
  createAdminDashboardCookie,
  adminDashboardPasswordRequired,
  isAdminDashboardConfigured,
  isAdminDashboardWallet,
  parseAdminDashboardSession,
  verifyAdminDashboardPassword,
} from "./adminDashboardSession.js";
import { attachVaultChat } from "./vaultChat.js";
import { attachOfficeRoom, evaluateOfficeAccess } from "./officeRoom.js";
import {
  clearXAuthCookies,
  completeXAuthCallback,
  createXAuthStart,
  parseXAuthSessionCookie,
  xAuthConfigured,
  xAuthPublicSession,
  xAuthSessionCookieName,
  parseCookieValue,
} from "./xAuth.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.maxImageBytes },
});

const app = express();
app.use(cors());
app.use(express.json({ limit: "12mb" }));

function readCookieHeader(req: Request, name: string): string | null {
  const raw = req.headers.cookie;
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k !== name) continue;
    return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return null;
}

function adminDashboardSessionWallet(req: Request): string | null {
  if (!isAdminDashboardConfigured()) return null;
  const raw = readCookieHeader(req, adminDashboardCookieName);
  if (!raw) return null;
  const parsed = parseAdminDashboardSession(raw);
  if (!parsed || parsed.exp < Date.now()) return null;
  if (!isAdminDashboardWallet(parsed.wallet)) return null;
  return parsed.wallet;
}

const MINTS_DIR = path.resolve(process.cwd(), env.mintsDir);
await fs.mkdir(MINTS_DIR, { recursive: true });

interface PendingMint {
  imageBuffer: Buffer;
  mime: string;
  printrnImageBuffer: Buffer;
  printrnImageMime: string;
  createdAt: number;
  badgeTraits: BadgeTraits;
  /** Global edition # reserved at /api/printrn time. */
  mintNumber: number;
  payerWallet: string;
  ownerWallet: string;
  /** Set after /api/mint/finalize uploads when fee payer is the user (for /api/mint/confirm). */
  finalizeUrls?: {
    imageUrl: string;
    pfpImageUrl: string;
    badgeMetadataUrl: string;
    storage: string;
  };
}
const PENDING_MINTS = new Map<string, PendingMint>();
const PENDING_TTL_MS = 30 * 60 * 1000;

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    printrnNetwork: env.printrn.network,
    nftNetwork: env.nft.network,
    mintFeePayer: env.nft.mintFeePayer,
    nftMerkleTree: env.nft.merkleTree?.toBase58() ?? null,
  });
});

/** Fast holder check: DB mint rows + Helius compressed badge IDs only (no token holdings RPC). */
app.get("/api/badge/ownership", async (req, res) => {
  try {
    const walletParam =
      typeof req.query.wallet === "string" ? req.query.wallet.trim() : "";
    if (!walletParam) {
      res.status(400).json({ error: "wallet required" });
      return;
    }
    const [hasDb, chainIds] = await Promise.all([
      Promise.resolve(hasMintedBadgeForWallet(walletParam)),
      listCompressedBadgeAssetIdsForWallet(walletParam),
    ]);
    const mintedRows = findMintedByWallet(walletParam);
    const dbAssetSet = new Set(
      mintedRows
        .map((row) => row.asset_id)
        .filter((id): id is string => Boolean(id)),
    );
    const dbAssetId =
      mintedRows[0] != null &&
      typeof mintedRows[0].asset_id === "string" &&
      mintedRows[0].asset_id.length > 0
        ? mintedRows[0].asset_id
        : null;
    const primaryChain = chainIds[0] ?? null;
    const mintedAssetId = dbAssetId || primaryChain || null;
    const hasOnChain = chainIds.length > 0;
    const hasBadge = hasDb || hasOnChain;
    const chainOnly = Boolean(
      mintedAssetId &&
        chainIds.includes(mintedAssetId) &&
        !dbAssetSet.has(mintedAssetId),
    );
    res.set("Cache-Control", "private, max-age=15");
    res.json({
      wallet: walletParam,
      hasBadge,
      hasMintedRecord: hasDb,
      hasOnChainBadge: hasOnChain,
      mintedAssetId: mintedAssetId ?? undefined,
      chainOnly,
    });
  } catch (err) {
    res.status(500).json({ error: errorMessage(err) });
  }
});

app.get("/api/badge/traits", async (req, res) => {
  try {
    const walletParam =
      typeof req.query.wallet === "string" ? req.query.wallet.trim() : "";
    if (!walletParam) {
      res.json({
        wallet: null,
        traits: buildPlaceholderTraits(),
      });
      return;
    }
    try {
      const [holdings, supplyUi, burnedUi, wm, chainBadgeAssetIds] =
        await Promise.all([
          getHoldings(walletParam),
          getPrintrnSupplyUi(),
          totalBurnedByWalletUi(walletParam),
          globalMintWatermark(),
          listCompressedBadgeAssetIdsForWallet(walletParam),
        ]);
      const collectionMintedTotal = wm.watermark;
      const nextMintNumberGlobal = wm.watermark + 1;
      const partial = buildBadgeTraits({
        wallet: walletParam,
        holdings,
        supplyUi,
        burnedUi,
      });
      // Use the deterministic fallback title so the slot fills immediately.
      // The AI-generated title from Gemini replaces it on PRINTRN IT / resync.
      const previewTitle = partial.fired
        ? "TERMINATED"
        : pickFallbackTitle(partial.departmentScore, partial.clearanceLevel);
      const mintedRows = findMintedByWallet(walletParam);
      const latestMinted = mintedRows[0];
      let latestMintNumber =
        latestMinted != null ? latestMinted.mint_number : null;
      let mintedAssetId =
        latestMinted != null &&
        typeof latestMinted.asset_id === "string" &&
        latestMinted.asset_id.length > 0
          ? latestMinted.asset_id
          : null;

      if (!mintedAssetId && chainBadgeAssetIds.length > 0) {
        const primaryId = chainBadgeAssetIds[0]!;
        mintedAssetId = primaryId;
        const onChain = await fetchDasAsset(primaryId);
        const metaName = dasMetadataName(onChain);
        const parsed = parseBadgeEditionFromMetadataName(metaName);
        if (parsed != null) {
          latestMintNumber = parsed;
        }
      }

      const isHolder = Boolean(mintedAssetId);
      const traitsPayload: Record<string, unknown> = {
        ...partial,
        employeeName: `${walletParam.slice(0, 4)}…${walletParam.slice(-4)}`,
        title: previewTitle,
        collectionMintedTotal,
      };
      if (isHolder) {
        if (latestMintNumber != null) {
          traitsPayload.mintNumber = latestMintNumber;
        }
      } else {
        traitsPayload.nextMintNumber = nextMintNumberGlobal;
      }

      res.json({
        wallet: walletParam,
        collectionMintedTotal,
        nextMintNumber: isHolder ? undefined : nextMintNumberGlobal,
        mintedAssetId: mintedAssetId ?? undefined,
        traits: traitsPayload,
      });
    } catch (err) {
      res.json({
        wallet: walletParam,
        traits: buildPlaceholderTraits({
          walletShort: `${walletParam.slice(0, 4)}…${walletParam.slice(-4)}`,
        }),
        warning: errorMessage(err),
      });
    }
  } catch (err) {
    res.status(500).json({ error: errorMessage(err) });
  }
});

app.get("/api/stats", async (_req, res) => {
  try {
    const stats = await getSiteStats();
    res.json(stats);
  } catch (err) {
    res.status(500).json({ error: errorMessage(err) });
  }
});

app.get("/api/staking/leaderboard", async (req, res) => {
  try {
    const rawLimit = Number(req.query.limit ?? 100);
    const limit = Number.isFinite(rawLimit)
      ? Math.max(1, Math.min(500, Math.floor(rawLimit)))
      : 100;
    if (env.stakingLeaderboardUpstream) {
      const base = env.stakingLeaderboardUpstream;
      const url = `${base}/api/staking/leaderboard?limit=${encodeURIComponent(String(limit))}`;
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 15_000);
      let remote: globalThis.Response;
      let text: string;
      try {
        remote = await fetch(url, { signal: ac.signal });
        text = await remote.text();
      } catch (e) {
        res.status(502).json({
          error: `staking leaderboard upstream unreachable: ${errorMessage(e)}`,
        });
        return;
      } finally {
        clearTimeout(timer);
      }
      if (!remote.ok) {
        res
          .status(502)
          .json({
            error: `staking leaderboard upstream returned ${remote.status}`,
          });
        return;
      }
      let payload: unknown;
      try {
        payload = JSON.parse(text) as unknown;
      } catch {
        res.status(502).json({ error: "staking leaderboard upstream: bad JSON" });
        return;
      }
      res.set("Cache-Control", "public, max-age=60");
      res.json(payload);
      return;
    }
    const rows = getTopStakers(limit);
    const totals = getStakingTotals();
    const status = indexerStatus();
    res.set("Cache-Control", "no-store");
    res.json({
      indexedAt: status.lastRun,
      activeStakers: totals.activeStakers,
      totalStaked: totals.totalStaked,
      leaderboard: rows.map((r, i) => ({
        rank: i + 1,
        wallet: r.wallet,
        staked: r.staked_ui,
        updatedAt: r.updated_at,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: errorMessage(err) });
  }
});

app.get("/api/x/leaderboard", (req, res) => {
  try {
    const rawLimit = Number(req.query.limit ?? 100);
    const limit = Number.isFinite(rawLimit)
      ? Math.max(1, Math.min(500, Math.floor(rawLimit)))
      : 100;
    const rows = getXMentionLeaderboard(limit);
    const stats = getXMentionLeaderboardStats();
    res.set("Cache-Control", "no-store");
    res.json({
      totalShoutouts: stats.totalShoutouts,
      uniqueHandles: stats.uniqueHandles,
      lastCreditedAt: stats.lastCreditedAt,
      leaderboard: rows.map((r, i) => ({
        rank: i + 1,
        handle: r.display_handle,
        handleLower: r.handle_lower,
        points: r.points,
        mentions: r.mention_count,
        pfpUrl: r.pfp_url,
        aiQuarantinePending: Boolean(r.ai_quarantine_pending),
      })),
    });
  } catch (err) {
    res.status(500).json({ error: errorMessage(err) });
  }
});

app.get("/api/x/feed", (req, res) => {
  try {
    const rawLimit = Number(req.query.limit ?? 8);
    const limit = Number.isFinite(rawLimit)
      ? Math.max(1, Math.min(20, Math.floor(rawLimit)))
      : 8;
    const handle =
      typeof req.query.handle === "string" ? req.query.handle.trim() : "";
    const rows = handle
      ? listApprovedMentionsForFeedByHandle(handle, limit)
      : listApprovedMentionsForFeed(limit);
    const stats = getXMentionLeaderboardStats();
    res.set("Cache-Control", "no-store");
    res.json({
      handle: handle || null,
      lastCreditedAt: stats.lastCreditedAt,
      feed: rows.map((r) => ({
        tweetId: r.tweet_id,
        tweetUrl: r.tweet_url,
        handle: r.display_handle,
        handleLower: r.handle_lower,
        textPreview: r.text_preview,
        pfpUrl: r.pfp_url,
        createdAt: r.created_at,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: errorMessage(err) });
  }
});

app.get("/api/x/auth/config", (_req, res) => {
  res.json({
    configured: xAuthConfigured(),
    redirectUri: env.xAuth.redirectUri,
    scopes: env.xAuth.scopes,
  });
});

app.get("/api/x/auth/start", (_req, res) => {
  if (!xAuthConfigured()) {
    res.status(503).json({
      error:
        "X OAuth is not configured. Set X_OAUTH_CLIENT_ID and X_AUTH_SESSION_SECRET.",
      redirectUri: env.xAuth.redirectUri,
    });
    return;
  }
  try {
    const start = createXAuthStart();
    res.setHeader("Set-Cookie", start.cookie);
    res.redirect(start.url);
  } catch (err) {
    res.status(500).json({ error: errorMessage(err) });
  }
});

app.get("/api/x/auth/callback", async (req, res) => {
  const error = typeof req.query.error === "string" ? req.query.error : "";
  if (error) {
    res.redirect(`${env.xAuth.successPath}?x_error=${encodeURIComponent(error)}`);
    return;
  }
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const state = typeof req.query.state === "string" ? req.query.state : "";
  if (!code || !state) {
    res.redirect(`${env.xAuth.successPath}?x_error=missing_code`);
    return;
  }
  try {
    if (state.startsWith("eco.")) {
      const result = await completeXEcoBotAuthCallback({ code, state });
      res
        .status(200)
        .send(
          `X eco bot authorized. Scopes: ${result.scopes.join(", ") || "unknown"}. You can close this tab.`,
        );
      return;
    }
    const stateCookie = parseCookieValue(req.headers.cookie, "printrn_x_oauth");
    const result = await completeXAuthCallback({ code, state, stateCookie });
    res.setHeader("Set-Cookie", [
      result.cookie,
      clearXAuthCookies().find((c) => c.startsWith("printrn_x_oauth="))!,
    ]);
    res.redirect(`${env.xAuth.successPath}?x_login=1`);
  } catch (err) {
    console.warn("[x-auth] callback failed:", err);
    res.redirect(`${env.xAuth.successPath}?x_error=auth_failed`);
  }
});

app.get("/api/x/auth/me", (req, res) => {
  const token = readCookieHeader(req, xAuthSessionCookieName);
  const session = parseXAuthSessionCookie(token);
  res.json({
    authenticated: !!session,
    user: session ? xAuthPublicSession(session) : null,
    configured: xAuthConfigured(),
  });
});

app.post("/api/x/auth/logout", (_req, res) => {
  res.setHeader("Set-Cookie", clearXAuthCookies());
  res.json({ ok: true });
});

app.get("/api/x-eco-bot/auth/start", (req, res) => {
  const wallet = adminDashboardSessionWallet(req);
  const adminHeaderOk = isAdmin(req);
  const queryToken =
    typeof req.query.adminToken === "string" ? req.query.adminToken : "";
  const queryTokenOk = Boolean(env.adminToken && queryToken === env.adminToken);
  if (!wallet && !adminHeaderOk && !queryTokenOk) {
    res.status(401).send("unauthorized");
    return;
  }
  try {
    const start = createXEcoBotAuthStart();
    res.redirect(start.url);
  } catch (err) {
    res.status(500).send(errorMessage(err));
  }
});

app.post("/api/webhooks/x-eco-bot/helius", async (req, res) => {
  const secret =
    req.header("x-eco-bot-secret") ??
    req.header("authorization") ??
    (typeof req.query.secret === "string" ? req.query.secret : undefined);
  if (!verifyXEcoBotWebhookSecret(secret)) {
    res.status(401).json({ error: "invalid webhook secret" });
    return;
  }
  try {
    const result = await processHeliusEcoWebhook(req.body);
    res.json(result);
  } catch (err) {
    console.warn("[x-eco-bot] webhook failed:", err);
    res.status(500).json({ error: errorMessage(err) });
  }
});

app.get("/api/x-eco-bot/auth/callback", async (req, res) => {
  const error = typeof req.query.error === "string" ? req.query.error : "";
  if (error) {
    res.status(400).send(`X eco bot auth failed: ${error}`);
    return;
  }
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const state = typeof req.query.state === "string" ? req.query.state : "";
  if (!code || !state) {
    res.status(400).send("X eco bot auth failed: missing code/state");
    return;
  }
  try {
    const result = await completeXEcoBotAuthCallback({ code, state });
    res
      .status(200)
      .send(
        `X eco bot authorized. Scopes: ${result.scopes.join(", ") || "unknown"}. You can close this tab.`,
      );
  } catch (err) {
    console.warn("[x-eco-bot] auth callback failed:", err);
    res.status(500).send(`X eco bot auth failed: ${errorMessage(err)}`);
  }
});

app.get("/api/office/access", async (req, res) => {
  try {
    const wallet =
      typeof req.query.wallet === "string" ? req.query.wallet.trim() : "";
    if (!wallet) {
      res.status(400).json({ error: "wallet required" });
      return;
    }
    res.set("Cache-Control", "private, no-store");
    res.json(await evaluateOfficeAccess(wallet));
  } catch (err) {
    const raw = errorMessage(err) || "";
    const rateLimited =
      /413|429|payload too large|too many requests|rate limit/i.test(raw);
    res.status(rateLimited ? 503 : 400).json({
      error: rateLimited
        ? "Solana RPC is rate-limiting us right now. Try again in a few seconds."
        : raw || "office access lookup failed",
    });
  }
});

app.get("/api/admin-dash/wallet-eligible", (req, res) => {
  if (!isAdminDashboardConfigured()) {
    res.json({
      eligible: false,
      configured: false,
      passwordRequired: false,
    });
    return;
  }
  const w = typeof req.query.wallet === "string" ? req.query.wallet.trim() : "";
  if (!w) {
    res.status(400).json({ error: "wallet required" });
    return;
  }
  res.json({
    configured: true,
    eligible: isAdminDashboardWallet(w),
    passwordRequired: adminDashboardPasswordRequired(),
  });
});

app.post("/api/admin-dash/session", (req, res) => {
  if (!isAdminDashboardConfigured()) {
    res.status(503).json({ error: "admin dashboard not configured" });
    return;
  }
  try {
    const body = req.body ?? {};
    const auth = verifyWalletSignInPayload(body);
    if (!isAdminDashboardWallet(auth.wallet)) {
      res.status(403).json({ error: "wallet not on admin allowlist" });
      return;
    }
    if (!verifyAdminDashboardPassword(body.password)) {
      res.status(401).json({ error: "invalid password" });
      return;
    }
    res.setHeader("Set-Cookie", createAdminDashboardCookie(auth.wallet));
    res.json({ ok: true, wallet: new PublicKey(auth.wallet).toBase58() });
  } catch (err) {
    res.status(401).json({ error: errorMessage(err) });
  }
});

app.post("/api/admin-dash/logout", (_req, res) => {
  res.setHeader("Set-Cookie", clearAdminDashboardCookie());
  res.json({ ok: true });
});

app.get("/api/admin-dash/me", (req, res) => {
  if (!isAdminDashboardConfigured()) {
    res.status(503).json({ error: "admin dashboard not configured" });
    return;
  }
  const wallet = adminDashboardSessionWallet(req);
  if (!wallet) {
    res.status(401).json({ error: "not signed in" });
    return;
  }
  res.json({ ok: true, wallet });
});

app.get("/api/admin-dash/settings", (req, res) => {
  const wallet = adminDashboardSessionWallet(req);
  if (!wallet) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  const eff = getEffectiveXMentionIndexerConfig();
  const runtime = listRuntimeConfigKeys("x_mention_");
  res.json({
    wallet,
    runtimeKeys: runtime,
    effective: eff,
    envFallback: {
      searchQuery: env.xMentionIndexer.searchQuery,
      minAuthorTweetCount: env.xMentionIndexer.minAuthorTweetCount,
      minAuthorFollowers: env.xMentionIndexer.minAuthorFollowers,
      requireAuthorFollowsTarget: env.xMentionIndexer.requireAuthorFollowsTarget,
      followTargetUsername: env.xMentionIndexer.followTargetUsername,
    },
    followerAllowlistCount: countXFollowerIds(),
    indexer: {
      ...xMentionIndexerStatus(),
      enabled: env.xMentionIndexer.enabled,
      authMode: xMentionIndexerAuthMode(),
      intervalMs: env.xMentionIndexer.intervalMs,
      autoSchedule: env.xMentionIndexer.autoSchedule,
      runOnStartup: env.xMentionIndexer.runOnStartup,
    },
    verifier: {
      ...xTopTweetVerifierStatus(),
      enabled: env.xTopTweetVerifier.enabled,
      autoSchedule: env.xTopTweetVerifier.autoSchedule,
      intervalMs: env.xTopTweetVerifier.intervalMs,
      topHandles: env.xTopTweetVerifier.topHandles,
      tweetsPerHandle: env.xTopTweetVerifier.tweetsPerHandle,
    },
    aiCuration: {
      ...xAiCurationStatus(),
      quarantine: listAiQuarantineParticipants(),
      config: {
        autoSchedule: env.xAiCuration.autoSchedule,
        intervalMs: env.xAiCuration.intervalMs,
        maxTweetsPerRun: env.xAiCuration.maxTweetsPerRun,
      },
    },
    ecoBot: xEcoBotStatus(),
    adminDashboardSecretOk: adminDashboardSessionSecretConfigured(),
  });
});

app.get("/api/admin-dash/x-leaderboard", (req, res) => {
  const wallet = adminDashboardSessionWallet(req);
  if (!wallet) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    const rawLimit = Number(req.query.limit ?? 100);
    const limit = Number.isFinite(rawLimit)
      ? Math.max(1, Math.min(500, Math.floor(rawLimit)))
      : 100;
    const rows = getXMentionLeaderboard(limit, { skipAiReorder: true });
    const stats = getXMentionLeaderboardStats();
    res.set("Cache-Control", "no-store");
    res.json({
      totalShoutouts: stats.totalShoutouts,
      uniqueHandles: stats.uniqueHandles,
      lastCreditedAt: stats.lastCreditedAt,
      leaderboard: rows.map((r, i) => ({
        rank: i + 1,
        handle: r.display_handle,
        handleLower: r.handle_lower,
        points: r.points,
        mentions: r.mention_count,
        pfpUrl: r.pfp_url,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: errorMessage(err) });
  }
});

app.patch("/api/admin-dash/settings", (req, res) => {
  const wallet = adminDashboardSessionWallet(req);
  if (!wallet) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    const b = req.body ?? {};
    if (b.minAuthorTweetCount !== undefined) {
      const n = Math.floor(Number(b.minAuthorTweetCount));
      if (!Number.isFinite(n) || n < 0 || n > 10_000_000) {
        res.status(400).json({ error: "invalid minAuthorTweetCount" });
        return;
      }
      setRuntimeConfigValue("x_mention_min_author_tweets", String(n));
    }
    if (b.minAuthorFollowers !== undefined) {
      const n = Math.floor(Number(b.minAuthorFollowers));
      if (!Number.isFinite(n) || n < 0 || n > 500_000_000) {
        res.status(400).json({ error: "invalid minAuthorFollowers" });
        return;
      }
      setRuntimeConfigValue("x_mention_min_author_followers", String(n));
    }
    if (b.searchQuery !== undefined) {
      if (typeof b.searchQuery !== "string") {
        res.status(400).json({ error: "searchQuery must be string" });
        return;
      }
      const q = b.searchQuery.trim();
      if (q.length < 8 || q.length > 512) {
        res.status(400).json({ error: "searchQuery length" });
        return;
      }
      const low = q.toLowerCase();
      if (!low.includes("printrn")) {
        res.status(400).json({ error: "searchQuery must mention PRINTRN" });
        return;
      }
      setRuntimeConfigValue("x_mention_search_query", q);
    }
    if (b.requireAuthorFollows !== undefined) {
      if (typeof b.requireAuthorFollows !== "boolean") {
        res.status(400).json({ error: "requireAuthorFollows must be boolean" });
        return;
      }
      setRuntimeConfigValue(
        "x_mention_require_author_follows",
        b.requireAuthorFollows ? "true" : "false",
      );
    }
    res.json({ ok: true, effective: getEffectiveXMentionIndexerConfig() });
  } catch (err) {
    res.status(500).json({ error: errorMessage(err) });
  }
});

app.post("/api/admin-dash/x-mention-indexer/run", async (req, res) => {
  const wallet = adminDashboardSessionWallet(req);
  if (!wallet) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    const result = await runXMentionIndexOnce();
    res.json({
      ...result,
      status: xMentionIndexerStatus(),
      effective: getEffectiveXMentionIndexerConfig(),
    });
  } catch (err) {
    res.status(500).json({ error: errorMessage(err) });
  }
});

app.post("/api/admin-dash/x-top-tweet-verifier/run", async (req, res) => {
  const wallet = adminDashboardSessionWallet(req);
  if (!wallet) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    const result = await runXTopTweetVerifyOnce();
    res.json({ ...result, status: xTopTweetVerifierStatus() });
  } catch (err) {
    res.status(500).json({ error: errorMessage(err) });
  }
});

app.post("/api/admin-dash/x-ai-curation/run", async (req, res) => {
  const wallet = adminDashboardSessionWallet(req);
  if (!wallet) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    const result = await runXAiCurationOnce();
    res.json({
      ...result,
      status: xAiCurationStatus(),
      quarantine: listAiQuarantineParticipants(),
    });
  } catch (err) {
    res.status(500).json({ error: errorMessage(err) });
  }
});

app.post("/api/admin-dash/x-eco-bot/gainers/run", async (req, res) => {
  const wallet = adminDashboardSessionWallet(req);
  if (!wallet) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    const result = await runXEcoGainersOnce();
    res.json({ ...result, status: xEcoBotStatus() });
  } catch (err) {
    res.status(500).json({ error: errorMessage(err) });
  }
});

app.patch("/api/admin-dash/x-eco-bot/settings", (req, res) => {
  const wallet = adminDashboardSessionWallet(req);
  if (!wallet) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    const body = req.body ?? {};
    const result = updateXEcoBotSettings({
      minBuyUsd:
        body.minBuyUsd !== undefined ? Number(body.minBuyUsd) : undefined,
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: errorMessage(err) });
  }
});

app.post("/api/admin-dash/x-eco-bot/helius/sync", async (req, res) => {
  const wallet = adminDashboardSessionWallet(req);
  if (!wallet) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    const result = await syncXEcoBotHeliusWebhook();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: errorMessage(err) });
  }
});

app.get("/api/admin-dash/x-eco-bot/tokens", (req, res) => {
  const wallet = adminDashboardSessionWallet(req);
  if (!wallet) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    res.json({ tokens: listXEcoBotTokens(), status: xEcoBotStatus() });
  } catch (err) {
    res.status(500).json({ error: errorMessage(err) });
  }
});

app.post("/api/admin-dash/x-eco-bot/tokens", (req, res) => {
  const wallet = adminDashboardSessionWallet(req);
  if (!wallet) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    const body = req.body ?? {};
    const tokens = upsertXEcoBotToken({
      symbol: String(body.symbol ?? ""),
      name: typeof body.name === "string" ? body.name : undefined,
      mint: String(body.mint ?? ""),
      chainId: typeof body.chainId === "string" ? body.chainId : undefined,
      cashtag: typeof body.cashtag === "string" ? body.cashtag : undefined,
      pairUrl: typeof body.pairUrl === "string" ? body.pairUrl : undefined,
      poolAccounts: Array.isArray(body.poolAccounts)
        ? body.poolAccounts.map((p: unknown) => String(p))
        : undefined,
    });
    res.json({ ok: true, tokens, status: xEcoBotStatus() });
  } catch (err) {
    res.status(400).json({ error: errorMessage(err) });
  }
});

app.delete("/api/admin-dash/x-eco-bot/tokens/:mint", (req, res) => {
  const wallet = adminDashboardSessionWallet(req);
  if (!wallet) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    const tokens = removeXEcoBotToken(req.params.mint);
    res.json({ ok: true, tokens, status: xEcoBotStatus() });
  } catch (err) {
    res.status(400).json({ error: errorMessage(err) });
  }
});

app.post("/api/admin-dash/x-ai-quarantine/clear", (req, res) => {
  const wallet = adminDashboardSessionWallet(req);
  if (!wallet) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    const body = req.body ?? {};
    const handle = typeof body.handle === "string" ? body.handle : "";
    const r = clearParticipantAiQuarantine(handle);
    if (r.changes === 0) {
      res.status(404).json({ error: "no row for handle or already cleared" });
      return;
    }
    res.json({
      ok: true,
      quarantine: listAiQuarantineParticipants(),
    });
  } catch (err) {
    res.status(400).json({ error: errorMessage(err) });
  }
});

app.post("/api/admin-dash/x-mentions/disqualify", (req, res) => {
  const wallet = adminDashboardSessionWallet(req);
  if (!wallet) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    const body = req.body ?? {};
    const handle = typeof body.handle === "string" ? body.handle : "";
    const disqualified = Boolean(body.disqualified);
    const note =
      typeof body.note === "string" && body.note.trim()
        ? body.note.trim()
        : null;
    setXParticipantDisqualified({ handle, disqualified, note });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: errorMessage(err) });
  }
});

app.post("/api/admin-dash/x-mentions/moderate", (req, res) => {
  const wallet = adminDashboardSessionWallet(req);
  if (!wallet) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    const body = req.body ?? {};
    const tweetId = typeof body.tweetId === "string" ? body.tweetId : "";
    const action = body.action;
    if (action !== "reject" && action !== "delete") {
      res.status(400).json({ error: "action must be reject or delete" });
      return;
    }
    const r = moderateXMentionByTweetId({ tweetId, action });
    if (r.changes === 0) {
      res.status(404).json({ error: "tweet not found" });
      return;
    }
    res.json({ ok: true, ...r });
  } catch (err) {
    res.status(400).json({ error: errorMessage(err) });
  }
});

app.post("/api/admin/x-mentions", (req, res) => {
  if (!isAdmin(req)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    const body = req.body ?? {};
    const handle = typeof body.handle === "string" ? body.handle : "";
    const tweetId = typeof body.tweetId === "string" ? body.tweetId : "";
    const tweetUrl = typeof body.tweetUrl === "string" ? body.tweetUrl : "";
    const textPreview =
      typeof body.textPreview === "string" ? body.textPreview : "";
    const statusRaw = body.status;
    const status =
      statusRaw === "pending" || statusRaw === "rejected" || statusRaw === "approved"
        ? statusRaw
        : "approved";
    if (!textPreview.trim()) {
      res.status(400).json({
        error: "textPreview required (tweet excerpt; must mention $PRINTRN or @printrintrn)",
      });
      return;
    }
    const rawPoints = body.points;
    const points =
      rawPoints === undefined || rawPoints === null
        ? undefined
        : Number(rawPoints);
    const result = insertXMentionEntry({
      handle,
      tweetId,
      tweetUrl,
      textPreview,
      points: Number.isFinite(points) ? points : undefined,
      status,
      requirePrintrnInText: true,
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    const raw = String(err);
    if (/UNIQUE constraint failed/i.test(raw)) {
      res.status(409).json({ error: "tweet already recorded" });
      return;
    }
    res.status(400).json({ error: errorMessage(err) || "bad request" });
  }
});

app.post("/api/admin/x-mentions/disqualify", (req, res) => {
  if (!isAdmin(req)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    const body = req.body ?? {};
    const handle = typeof body.handle === "string" ? body.handle : "";
    const disqualified = Boolean(body.disqualified);
    const note =
      typeof body.note === "string" && body.note.trim()
        ? body.note.trim()
        : null;
    setXParticipantDisqualified({ handle, disqualified, note });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: errorMessage(err) });
  }
});

app.post("/api/auth/nonce", (req, res) => {
  try {
    const { wallet } = req.body ?? {};
    if (typeof wallet !== "string") {
      res.status(400).json({ error: "wallet required" });
      return;
    }
    res.json(issueNonce(wallet));
  } catch (err) {
    res.status(400).json({ error: errorMessage(err) });
  }
});

/**
 * Who is visiting: the browser passes `?wallet=` (connected signer or pasted
 * main wallet in burner mode). That wallet is the only identity signal here —
 * no cookie session for gate math.
 *
 * Balance path: `getHoldings` reads `wallet_holdings_cache` + `staked_balances`
 * (filled by the background staking indexer and live RPC on cache miss). We
 * intentionally do **not** run `processForwardOnce` on every page hit; the
 * indexer tick runs on its own timer so we are not crawling vault history per
 * visitor. Some backward crawl still happens inside the indexer process and
 * in rare stake fallbacks — see `solana.ts` / `stakingIndexer.ts`.
 */
app.get("/api/gate-status", async (req, res) => {
  try {
    const wallet =
      typeof req.query.wallet === "string" ? req.query.wallet.trim() : "";
    if (!wallet) {
      res.status(400).json({ error: "wallet required" });
      return;
    }
    const holdings = await getHoldings(wallet);
    const price = await getPrintrnPriceUsd();
    const usdValue = holdings.totalPrintrn * price.usd;
    res.json({
      eligible: usdValue >= env.gateUsdThreshold,
      badgeWallet: wallet,
      usdValue,
      thresholdUsd: env.gateUsdThreshold,
      priceUsd: price.usd,
      ...holdings,
    });
  } catch (err) {
    // Helius can hand back 413/429 mid-scan on hot wallets. Surface a
    // friendly message rather than the raw RPC payload so the UI doesn't
    // blast "413 PAYLOAD TOO LARGE..." into the eligibility line.
    const raw = errorMessage(err) || "";
    const rateLimited =
      /413|429|payload too large|too many requests|rate limit/i.test(raw);
    res.status(rateLimited ? 503 : 400).json({
      error: rateLimited
        ? "Solana RPC is rate-limiting us right now. Refresh balance in a few seconds."
        : raw || "balance lookup failed",
    });
  }
});

/**
 * Public read: badge ownership (DB mint row or on-chain cNFT in collection)
 * plus live clearance traits for NFT-gated site areas. Not signature-gated;
 * clients use it for UX only — protect sensitive data with auth if needed.
 *
 * Same rule as `/api/gate-status`: do not advance the staking indexer per
 * request; visitor wallet is `?wallet=` and balances come from cache + DB.
 */
app.get("/api/vault/access", async (req, res) => {
  try {
    const wallet =
      typeof req.query.wallet === "string" ? req.query.wallet.trim() : "";
    if (!wallet) {
      res.status(400).json({ error: "wallet required" });
      return;
    }
    if (isAdminDashboardWallet(wallet)) {
      res.set("Cache-Control", "private, no-store");
      res.json({
        wallet,
        hasBadge: true,
        hasMintedRecord: false,
        hasOnChainBadge: false,
        adminOverride: true,
        traits: {
          ...buildPlaceholderTraits(),
          wallet,
          title: "MAX CLEARANCE",
          fired: false,
          clearanceLevel: 5,
          clearancePercent: 100,
          departmentScore: "ADMIN",
        },
      });
      return;
    }
    const [holdings, supplyUi, burnedUi, onChainBadge] = await Promise.all([
      getHoldings(wallet),
      getPrintrnSupplyUi(),
      totalBurnedByWalletUi(wallet),
      walletHasOnChainPrintrnBadge(wallet),
    ]);
    const hasMintedRecord = hasMintedBadgeForWallet(wallet);
    const hasBadge = hasMintedRecord || onChainBadge;
    const traits = buildBadgeTraits({
      wallet,
      holdings,
      supplyUi,
      burnedUi,
    });
    const previewTitle = traits.fired
      ? "TERMINATED"
      : pickFallbackTitle(traits.departmentScore, traits.clearanceLevel);
    res.set("Cache-Control", "private, max-age=30");
    res.json({
      wallet,
      hasBadge,
      hasMintedRecord,
      hasOnChainBadge: onChainBadge,
      traits: {
        ...traits,
        title: previewTitle,
      },
    });
  } catch (err) {
    const raw = errorMessage(err) || "";
    const rateLimited =
      /413|429|payload too large|too many requests|rate limit/i.test(raw);
    res.status(rateLimited ? 503 : 400).json({
      error: rateLimited
        ? "Solana RPC is rate-limiting us right now. Try again in a few seconds."
        : raw || "vault access lookup failed",
    });
  }
});

app.post("/api/gate-check", async (req, res) => {
  try {
    const auth = parseAuth(req);
    const badgeWallet = readBadgeWallet(req.body?.badgeWallet, auth.wallet);
    const holdings = await getHoldings(badgeWallet);
    const price = await getPrintrnPriceUsd();
    const usdValue = holdings.totalPrintrn * price.usd;
    res.json({
      eligible: usdValue >= env.gateUsdThreshold,
      payerWallet: auth.wallet,
      badgeWallet,
      usdValue,
      thresholdUsd: env.gateUsdThreshold,
      priceUsd: price.usd,
      ...holdings,
    });
  } catch (err) {
    res.status(400).json({ error: errorMessage(err) });
  }
});

app.get("/api/game/config", (_req, res) => {
  const recipient = env.game.feeRecipientWallet;
  res.json({
    feePrintrn: env.game.feePrintrn,
    recipientWallet: recipient?.toBase58() ?? null,
    paymentEnabled: Boolean(recipient),
    printrnMint: env.printrn.mint.toBase58(),
    printrnNetwork: env.printrn.network,
    walletStandardChain:
      env.printrn.network === "devnet" ? "solana:devnet" : "solana:mainnet",
  });
});

app.post("/api/game/payment/build", async (req, res) => {
  try {
    const recipient = env.game.feeRecipientWallet;
    if (!recipient) {
      res.status(503).json({ error: "Game fee recipient is not configured" });
      return;
    }
    const wallet = typeof req.body?.wallet === "string" ? req.body.wallet.trim() : "";
    if (!wallet) {
      res.status(400).json({ error: "wallet required" });
      return;
    }
    const payer = new PublicKey(wallet);
    const payment = await buildPrintrnTransferTransaction({
      payer,
      recipientWallet: recipient,
      uiAmount: env.game.feePrintrn,
    });
    res.json({
      serializedPaymentTx: payment.transaction
        .serialize({ requireAllSignatures: false, verifySignatures: false })
        .toString("base64"),
      feePrintrn: env.game.feePrintrn,
      expectedRaw: payment.expectedRaw.toString(),
      decimals: payment.decimals,
      tokenProgramId: payment.tokenProgramId,
      recipientWallet: recipient.toBase58(),
      recipientTokenAccount: payment.recipientTokenAccount,
      printrnNetwork: env.printrn.network,
      walletStandardChain:
        env.printrn.network === "devnet" ? "solana:devnet" : "solana:mainnet",
    });
  } catch (err) {
    res.status(400).json({ error: errorMessage(err) });
  }
});

app.post("/api/game/payment/submit", async (req, res) => {
  try {
    const recipient = env.game.feeRecipientWallet;
    if (!recipient) {
      res.status(503).json({ error: "Game fee recipient is not configured" });
      return;
    }
    const wallet = typeof req.body?.wallet === "string" ? req.body.wallet.trim() : "";
    const signedPaymentTx =
      typeof req.body?.signedPaymentTx === "string"
        ? req.body.signedPaymentTx.trim()
        : "";
    if (!wallet) {
      res.status(400).json({ error: "wallet required" });
      return;
    }
    if (!signedPaymentTx) {
      res.status(400).json({ error: "signedPaymentTx required" });
      return;
    }
    const payer = new PublicKey(wallet);
    const expected = await buildPrintrnTransferTransaction({
      payer,
      recipientWallet: recipient,
      uiAmount: env.game.feePrintrn,
    });
    const result = await submitAndConfirmPrintrnTransfer({
      serializedTx: Buffer.from(signedPaymentTx, "base64"),
      payer,
      recipientWallet: recipient,
      expectedRaw: expected.expectedRaw,
    });
    res.json({
      ok: true,
      signature: result.signature,
      confirmedRaw: result.confirmedRaw.toString(),
      feePrintrn: env.game.feePrintrn,
      recipientWallet: recipient.toBase58(),
      printrnNetwork: env.printrn.network,
    });
  } catch (err) {
    res.status(400).json({ error: errorMessage(err) });
  }
});

app.post(
  "/api/printrn",
  upload.fields([
    { name: "image", maxCount: 1 },
    { name: "hat", maxCount: 1 },
    { name: "auth", maxCount: 1 },
    { name: "employeeName", maxCount: 1 },
    { name: "badgeWallet", maxCount: 1 },
    { name: "payerWallet", maxCount: 1 },
  ]),
  async (req: Request, res: Response) => {
    try {
      const files = req.files as
        | Record<string, Express.Multer.File[] | undefined>
        | undefined;

      // /api/printrn is a preview-generation endpoint: no signature is
      // required so users can see the AI-hatted badge before they commit
      // to signing the on-chain mint. Eligibility is enforced against the
      // badge wallet's real on-chain holdings (Helius), and `payerWallet`
      // is just claimed at this point. Finalize is signature-gated and
      // must match the stored payerWallet, so the worst a spammer can do
      // is burn our Gemini quota minting NFTs that go to the real holder.
      const employeeName = readOptionalFormText(files?.employeeName?.[0]);
      const badgeWalletInput = readOptionalFormText(files?.badgeWallet?.[0]);
      const payerWalletInput = readOptionalFormText(files?.payerWallet?.[0]);
      if (!badgeWalletInput) {
        res.status(400).json({ error: "badgeWallet required" });
        return;
      }
      const badgeWallet = readBadgeWallet(badgeWalletInput, badgeWalletInput);
      const payerWallet = payerWalletInput
        ? readBadgeWallet(payerWalletInput, badgeWallet)
        : badgeWallet;
      const holdings = await getHoldings(badgeWallet);
      const price = await getPrintrnPriceUsd();
      const usdValue = holdings.totalPrintrn * price.usd;
      if (usdValue < env.gateUsdThreshold) {
        res.status(402).json({
          error: "GATE_NOT_MET",
          usdValue,
          thresholdUsd: env.gateUsdThreshold,
          holdings,
        });
        return;
      }

      if (
        hasMintedBadgeForWallet(badgeWallet) ||
        (await walletHasOnChainPrintrnBadge(badgeWallet))
      ) {
        res.status(409).json({
          error: "BADGE_ALREADY_MINTED",
          message:
            "This wallet already has a PRINTRN badge on file. Use Update badge to change art or traits — second mints are disabled.",
          badgeWallet,
        });
        return;
      }

      const image = files?.image?.[0];
      if (!image) {
        res.status(400).json({ error: "Missing image file" });
        return;
      }

      const hat = await resolveHatBuffer(files?.hat?.[0]);
      if (!hat) {
        res
          .status(500)
          .json({ error: "Hat reference unavailable on the server" });
        return;
      }

      const result = await callPrintrn({
        image: {
          data: image.buffer,
          mime: image.mimetype || "image/png",
        },
        hat,
      });
      if (!result) {
        res.status(502).json({ error: "Gemini returned no image" });
        return;
      }

      const mintNumber = await nextGlobalMintNumber();
      const mintId = crypto.randomUUID();
      const [supplyUi, burnedUi] = await Promise.all([
        getPrintrnSupplyUi(),
        totalBurnedByWalletUi(badgeWallet),
      ]);
      const partialTraits = buildBadgeTraits({
        wallet: badgeWallet,
        employeeName,
        holdings,
        supplyUi,
        burnedUi,
      });
      const aiTitle = await generateBadgeTitle({
        departmentScore: partialTraits.departmentScore,
        clearanceLevel: partialTraits.clearanceLevel,
        burnStatus: partialTraits.burnStatus,
        burnStatusLevel: partialTraits.burnStatusLevel,
        walletShortHash: badgeWallet.slice(0, 6),
      });
      const badgeTraits = { ...partialTraits, title: aiTitle, mintNumber };
      const badgeImage = await renderBadgePng({
        pfpImage: result.data,
        pfpMime: result.mime,
        mintId,
        mintNumber,
        traits: badgeTraits,
      });

      PENDING_MINTS.set(mintId, {
        imageBuffer: badgeImage,
        mime: "image/png",
        printrnImageBuffer: result.data,
        printrnImageMime: result.mime,
        createdAt: Date.now(),
        badgeTraits,
        mintNumber,
        payerWallet,
        ownerWallet: badgeWallet,
      });
      sweepPending();

      recordGenerated({
        id: mintId,
        wallet: badgeWallet,
        fileName: `${mintId}.png`,
        mime: "image/png",
        bytes: badgeImage.length,
        employeeName: badgeTraits.employeeName,
        departmentScore: badgeTraits.departmentScore,
        clearanceLevel: badgeTraits.clearanceLevel,
        clearancePercent: badgeTraits.clearancePercent,
        burnStatus: badgeTraits.burnStatus,
        burnStatusLevel: badgeTraits.burnStatusLevel,
        burnStatusPercent: badgeTraits.burnStatusPercent,
        badgeTitle: badgeTraits.title,
        fired: badgeTraits.fired,
        mintNumber,
      });

      res.json({
        mintId,
        mintNumber,
        image: `data:image/png;base64,${badgeImage.toString("base64")}`,
        printrnImage: `data:${result.mime};base64,${result.data.toString("base64")}`,
        mimeType: "image/png",
        badgeTraits,
        holdings,
        priceUsd: price.usd,
        payerWallet,
        badgeWallet,
      });
    } catch (err) {
      res.status(500).json({ error: errorMessage(err) });
    }
  },
);

app.post("/api/mint/finalize", async (req, res) => {
  let mintIdForError: string | null = null;
  try {
    const auth = parseAuth(req);
    const { mintId } = req.body ?? {};
    const pending = typeof mintId === "string" ? PENDING_MINTS.get(mintId) : null;
    if (!pending) {
      res.status(404).json({ error: "Unknown or expired mintId" });
      return;
    }
    if (pending.payerWallet !== auth.wallet) {
      res.status(403).json({ error: "Mint must be finalized by the wallet that generated it" });
      return;
    }
    mintIdForError = mintId;

    if (
      findConflictingMintedBadge(pending.ownerWallet, mintId) ||
      (await walletHasOnChainPrintrnBadge(pending.ownerWallet))
    ) {
      res.status(409).json({
        error: "BADGE_ALREADY_MINTED",
        message:
          "This badge wallet already has a minted PRINTRN badge. Only one badge per wallet is allowed.",
      });
      return;
    }
    const existingRow = findById(mintId);
    if (existingRow?.status === "minted" && existingRow.asset_id) {
      res.status(409).json({
        error: "MINT_SESSION_ALREADY_COMPLETE",
        message: "This mint session is already completed.",
      });
      return;
    }

    // v1: no $PRINTRN burn for minting — Solana gas only. Badge traits
    // (including burn_status) were already computed at /api/printrn time
    // against the wallet's historical on-chain burns and stay as-is.

    // v1: only ONE cNFT — the badge — but we still upload the AI hat-PFP
    // image off-server so resync can re-render the badge against the
    // existing PFP without forcing the user to re-upload their face.
    const pfpFileName = `${mintId}-pfp.png`;
    const pfpUploaded = await getStorageProvider().upload({
      data: pending.printrnImageBuffer,
      mime: pending.printrnImageMime || "image/png",
      fileName: pfpFileName,
    });

    const filename = `${mintId}-badge.png`;
    const storage = getStorageProvider();
    const uploaded = await storage.upload({
      data: pending.imageBuffer,
      mime: pending.mime || "image/png",
      fileName: filename,
    });
    const imageUrl = uploaded.url;
    recordPinned({
      id: mintId,
      pinataFileId: uploaded.pinataFileId ?? null,
      cid: uploaded.ipfsHash ?? null,
      imageUrl,
      pinataGroupId:
        uploaded.storage === "pinata" ? env.storage.pinataGroupId : null,
      storageProvider: uploaded.storage,
    });

    const badgeAttributes = [
      { trait_type: "Employee", value: pending.badgeTraits.employeeName },
      { trait_type: "Department", value: "PRINTRN" },
      { trait_type: "Title", value: pending.badgeTraits.title },
      {
        trait_type: "Department Score",
        value: formatDepartmentScoreLabel(pending.badgeTraits.departmentScore),
      },
      {
        trait_type: "Clearance Level",
        value: String(pending.badgeTraits.clearanceLevel),
      },
      {
        trait_type: "Clearance Percent",
        value: `${pending.badgeTraits.clearancePercent.toFixed(3)}%`,
      },
      {
        trait_type: "Burn Status",
        value: pending.badgeTraits.burnStatus,
      },
      {
        trait_type: "Burn Status Level",
        value: String(pending.badgeTraits.burnStatusLevel),
      },
      {
        trait_type: "Burn Status Percent",
        value: `${pending.badgeTraits.burnStatusPercent.toFixed(3)}%`,
      },
      {
        trait_type: "Fired",
        value: pending.badgeTraits.fired ? "YES" : "NO",
      },
      {
        trait_type: "Wallet PRINTRN",
        value: String(pending.badgeTraits.walletPrintrn),
      },
      {
        trait_type: "Staked PRINTRN",
        value: String(pending.badgeTraits.stakedPrintrn),
      },
      { trait_type: "Badge Wallet", value: pending.ownerWallet },
      { trait_type: "Mint Payer", value: auth.wallet },
    ];
    const editionLabel = String(pending.mintNumber);
    const badgeName = badgeDisplayName(editionLabel);
    const badgeDescMint = badgeDescriptionMint();
    const badgeMetadata = await uploadNftMetadata({
      id: mintId,
      kind: "badge",
      name: badgeName,
      description: badgeDescMint,
      imageUrl,
      attributes: badgeAttributes,
    });

    if (env.nft.mintFeePayer === "user") {
      if (!env.nft.useOwnTree) {
        res.status(400).json({
          error:
            "NFT_MINT_FEE_PAYER=user requires NFT_USE_OWN_TREE=true (Helius mint path cannot user-pay)",
        });
        return;
      }
      const serialized = await buildMintCompressedNftSerializedForUserFeePayer({
        ownerWallet: pending.ownerWallet,
        metadataUri: badgeMetadata.url,
        imageUrl,
        name: badgeName,
        description: badgeDescMint,
        kind: "badge",
        attributes: badgeAttributes,
        feePayerWallet: auth.wallet,
      });
      pending.finalizeUrls = {
        imageUrl,
        pfpImageUrl: pfpUploaded.url,
        badgeMetadataUrl: badgeMetadata.url,
        storage: uploaded.storage,
      };
      const mintSubmitRpcUrl = rpcUrl(env.nft.network);
      return res.json({
        mintFeePayer: "user",
        serializedMintTx: Buffer.from(serialized).toString("base64"),
        mintSubmitRpcUrl,
        walletStandardChain:
          env.nft.network === "devnet" ? "solana:devnet" : "solana:mainnet",
        mintId,
        nftNetwork: env.nft.network,
        mintNumber: pending.mintNumber,
        imageUrl,
        pfpImageUrl: pfpUploaded.url,
        badgeMetadataUrl: badgeMetadata.url,
        storage: uploaded.storage,
        payerWallet: auth.wallet,
        badgeWallet: pending.ownerWallet,
        badgeTraits: pending.badgeTraits,
      });
    }

    let mint: Awaited<ReturnType<typeof mintCompressedNft>>;
    try {
      mint = await mintCompressedNft({
        ownerWallet: pending.ownerWallet,
        metadataUri: badgeMetadata.url,
        imageUrl,
        name: badgeName,
        description: badgeDescMint,
        kind: "badge",
        attributes: badgeAttributes,
      });
    } catch (mintErr) {
      recordError({
        id: mintId,
        status: "mint_failed_pinned",
        error: errorMessage(mintErr),
      });
      throw mintErr;
    }

    PENDING_MINTS.delete(mintId);
    recordMinted({
      id: mintId,
      assetId: mint.assetId,
      mintSignature: mint.signature,
      nftNetwork: mint.network,
      badgeMetadataUrl: badgeMetadata.url,
      pfpAssetId: null,
      pfpMintSignature: null,
      pfpImageUrl: pfpUploaded.url,
      pfpMetadataUrl: null,
    });

    res.json({
      assetId: mint.assetId,
      mintSignature: mint.signature,
      nftNetwork: mint.network,
      imageUrl,
      pfpImageUrl: pfpUploaded.url,
      badgeMetadataUrl: badgeMetadata.url,
      storage: uploaded.storage,
      payerWallet: auth.wallet,
      badgeWallet: pending.ownerWallet,
      badgeTraits: pending.badgeTraits,
      mintNumber: pending.mintNumber,
    });
  } catch (err) {
    if (mintIdForError) {
      const cur = findById(mintIdForError);
      if (cur && cur.status !== "mint_failed_pinned" && cur.status !== "minted") {
        recordError({
          id: mintIdForError,
          status: "failed",
          error: errorMessage(err),
        });
      }
    }
    res.status(500).json({ error: errorMessage(err) });
  }
});

app.post("/api/mint/confirm", async (req, res) => {
  let mintIdForErr: string | null = null;
  try {
    const auth = parseAuth(req);
    const { mintId, mintSignature } = req.body ?? {};
    if (typeof mintId !== "string" || !mintId.trim()) {
      res.status(400).json({ error: "mintId required" });
      return;
    }
    if (typeof mintSignature !== "string" || !mintSignature.trim()) {
      res.status(400).json({ error: "mintSignature required" });
      return;
    }
    const pending = PENDING_MINTS.get(mintId);
    if (!pending) {
      res.status(404).json({ error: "Unknown or expired mintId" });
      return;
    }
    if (pending.payerWallet !== auth.wallet) {
      res.status(403).json({
        error: "Mint confirm must use the wallet that started the mint session",
      });
      return;
    }
    if (!pending.finalizeUrls) {
      res.status(400).json({
        error: "This mint session is not waiting for an on-chain transaction",
      });
      return;
    }
    mintIdForErr = mintId;

    // Do not call walletHasOnChainPrintrnBadge here: right after a successful
    // mint, Helius DAS can already list the new cNFT and would make this look
    // like a "second mint" and block confirm with 409 while the user is only
    // finishing this session. finalize already guarded starting a new mint.
    if (findConflictingMintedBadge(pending.ownerWallet, mintId)) {
      res.status(409).json({
        error: "BADGE_ALREADY_MINTED",
        message:
          "This badge wallet already has a minted PRINTRN badge. Only one badge per wallet is allowed.",
      });
      return;
    }
    const rowBeforeConfirm = findById(mintId);
    if (rowBeforeConfirm?.status === "minted" && rowBeforeConfirm.asset_id) {
      res.status(409).json({
        error: "MINT_SESSION_ALREADY_COMPLETE",
        message: "This mint session is already completed.",
      });
      return;
    }

    const mint = await confirmUserPaidMintFromChain(
      mintSignature.trim(),
      pending.ownerWallet,
    );
    const urls = pending.finalizeUrls;
    PENDING_MINTS.delete(mintId);
    recordMinted({
      id: mintId,
      assetId: mint.assetId,
      mintSignature: mint.signature,
      nftNetwork: mint.network,
      badgeMetadataUrl: urls.badgeMetadataUrl,
      pfpAssetId: null,
      pfpMintSignature: null,
      pfpImageUrl: urls.pfpImageUrl,
      pfpMetadataUrl: null,
    });
    res.json({
      assetId: mint.assetId,
      mintSignature: mint.signature,
      nftNetwork: mint.network,
      imageUrl: urls.imageUrl,
      pfpImageUrl: urls.pfpImageUrl,
      badgeMetadataUrl: urls.badgeMetadataUrl,
      storage: urls.storage,
      payerWallet: auth.wallet,
      badgeWallet: pending.ownerWallet,
      badgeTraits: pending.badgeTraits,
      mintNumber: pending.mintNumber,
    });
  } catch (err) {
    if (mintIdForErr) {
      const cur = findById(mintIdForErr);
      if (cur && cur.status !== "minted" && cur.status !== "mint_failed_pinned") {
        recordError({
          id: mintIdForErr,
          status: "failed",
          error: errorMessage(err),
        });
      }
    }
    res.status(500).json({ error: errorMessage(err) });
  }
});

app.post("/api/mint/submit", async (req, res) => {
  let mintIdForErr: string | null = null;
  try {
    const auth = parseAuth(req);
    const { mintId, signedMintTx } = req.body ?? {};
    if (typeof mintId !== "string" || !mintId.trim()) {
      res.status(400).json({ error: "mintId required" });
      return;
    }
    if (typeof signedMintTx !== "string" || !signedMintTx.trim()) {
      res.status(400).json({ error: "signedMintTx required" });
      return;
    }
    const pending = PENDING_MINTS.get(mintId);
    if (!pending) {
      res.status(404).json({ error: "Unknown or expired mintId" });
      return;
    }
    if (pending.payerWallet !== auth.wallet) {
      res.status(403).json({
        error: "Mint submit must use the wallet that started the mint session",
      });
      return;
    }
    if (!pending.finalizeUrls) {
      res.status(400).json({
        error: "This mint session is not waiting for an on-chain transaction",
      });
      return;
    }
    mintIdForErr = mintId;

    if (findConflictingMintedBadge(pending.ownerWallet, mintId)) {
      res.status(409).json({
        error: "BADGE_ALREADY_MINTED",
        message:
          "This badge wallet already has a minted PRINTRN badge. Only one badge per wallet is allowed.",
      });
      return;
    }
    const rowBeforeSubmit = findById(mintId);
    if (rowBeforeSubmit?.status === "minted" && rowBeforeSubmit.asset_id) {
      res.status(409).json({
        error: "MINT_SESSION_ALREADY_COMPLETE",
        message: "This mint session is already completed.",
      });
      return;
    }

    let serialized: Uint8Array;
    try {
      serialized = Buffer.from(signedMintTx, "base64");
    } catch {
      res.status(400).json({ error: "signedMintTx must be base64" });
      return;
    }
    const mint = await submitUserSignedMintTransaction({
      serializedSignedTx: serialized,
      expectedFeePayerWallet: auth.wallet,
      expectedOwnerWallet: pending.ownerWallet,
    });
    const urls = pending.finalizeUrls;
    PENDING_MINTS.delete(mintId);
    recordMinted({
      id: mintId,
      assetId: mint.assetId,
      mintSignature: mint.signature,
      nftNetwork: mint.network,
      badgeMetadataUrl: urls.badgeMetadataUrl,
      pfpAssetId: null,
      pfpMintSignature: null,
      pfpImageUrl: urls.pfpImageUrl,
      pfpMetadataUrl: null,
    });
    res.json({
      assetId: mint.assetId,
      mintSignature: mint.signature,
      nftNetwork: mint.network,
      imageUrl: urls.imageUrl,
      pfpImageUrl: urls.pfpImageUrl,
      badgeMetadataUrl: urls.badgeMetadataUrl,
      storage: urls.storage,
      payerWallet: auth.wallet,
      badgeWallet: pending.ownerWallet,
      badgeTraits: pending.badgeTraits,
      mintNumber: pending.mintNumber,
    });
  } catch (err) {
    if (mintIdForErr) {
      const cur = findById(mintIdForErr);
      if (cur && cur.status !== "minted" && cur.status !== "mint_failed_pinned") {
        recordError({
          id: mintIdForErr,
          status: "failed",
          error: errorMessage(err),
        });
      }
    }
    res.status(500).json({ error: errorMessage(err) });
  }
});

app.get("/api/me/generations", async (req, res) => {
  try {
    const wallet = req.query.wallet;
    if (typeof wallet !== "string" || !wallet) {
      res.status(400).json({ error: "wallet required" });
      return;
    }
    const rows = listForWallet(wallet, 50);
    res.json({ generations: rows });
  } catch (err) {
    res.status(500).json({ error: errorMessage(err) });
  }
});

app.get("/api/badge/resync-status", async (req, res) => {
  try {
    const wallet = req.query.wallet;
    if (typeof wallet !== "string" || !wallet) {
      res.status(400).json({ error: "wallet required" });
      return;
    }
    const rows = listForWallet(wallet, 50).filter(
      (row) => row.status === "minted" && row.asset_id,
    );
    const [holdings, supplyUi, burnedUi, chainAssetIds] = await Promise.all([
      getHoldings(wallet),
      getPrintrnSupplyUi(),
      totalBurnedByWalletUi(wallet),
      listCompressedBadgeAssetIdsForWallet(wallet),
    ]);
    const current = buildBadgeTraits({
      wallet,
      holdings,
      supplyUi,
      burnedUi,
    });
    const dbAssetIds = new Set(
      rows.map((row) => row.asset_id).filter((id): id is string => Boolean(id)),
    );
    const badges: Array<{
      id: string | null;
      assetId: string | null;
      pfpAssetId: string | null;
      fired: boolean;
      shouldBeFired: boolean;
      chainOnly: boolean;
      stale: boolean;
      currentTraits: ReturnType<typeof buildBadgeTraits>;
      stored: {
        departmentScore: string | null;
        clearanceLevel: number | null;
        clearancePercent: number | null;
        fired: boolean;
      };
    }> = rows.map((row) => ({
      id: row.id,
      assetId: row.asset_id,
      pfpAssetId: row.pfp_asset_id,
      fired: Boolean(row.fired),
      shouldBeFired: current.fired,
      chainOnly: false,
      stale:
        Boolean(row.fired) !== current.fired ||
        row.clearance_level !== current.clearanceLevel ||
        row.department_score !== current.departmentScore,
      currentTraits: current,
      stored: {
        departmentScore: row.department_score,
        clearanceLevel: row.clearance_level,
        clearancePercent: row.clearance_percent,
        fired: Boolean(row.fired),
      },
    }));
    for (const assetId of chainAssetIds) {
      if (dbAssetIds.has(assetId)) continue;
      badges.push({
        id: null,
        assetId,
        pfpAssetId: null,
        fired: Boolean(current.fired),
        shouldBeFired: current.fired,
        chainOnly: true,
        stale: true,
        currentTraits: current,
        stored: {
          departmentScore: "—",
          clearanceLevel: null,
          clearancePercent: null,
          fired: false,
        },
      });
    }
    res.json({
      mintAndResyncPrintrnBurn: false,
      holdings,
      badges,
    });
  } catch (err) {
    res.status(500).json({ error: errorMessage(err) });
  }
});

app.post(
  "/api/badge/resync",
  upload.fields([
    { name: "image", maxCount: 1 },
    { name: "auth", maxCount: 1 },
    { name: "assetId", maxCount: 1 },
    { name: "badgeWallet", maxCount: 1 },
    { name: "employeeName", maxCount: 1 },
  ]),
  async (req: Request, res: Response) => {
    try {
      const files = req.files as
        | Record<string, Express.Multer.File[] | undefined>
        | undefined;
      const auth = parseAuthFromFormFile(files?.auth?.[0]);
      const assetId = readOptionalFormText(files?.assetId?.[0]);
      const badgeWalletInput = readOptionalFormText(files?.badgeWallet?.[0]);
      const employeeName = readOptionalFormText(files?.employeeName?.[0]);
      const effectiveBadgeWallet = badgeWalletInput || auth.wallet;

      if (!assetId) {
        res.status(400).json({ error: "assetId required" });
        return;
      }
      let row = findMintedByAssetId(assetId);
      if (!row || !row.asset_id) {
        const chainIds =
          await listCompressedBadgeAssetIdsForWallet(effectiveBadgeWallet);
        if (!chainIds.includes(assetId)) {
          res.status(404).json({ error: "minted badge not found" });
          return;
        }
        const onChain = await fetchDasAsset(assetId);
        const metaName = dasMetadataName(onChain);
        const parsedMint = parseBadgeEditionFromMetadataName(metaName);
        const displayName =
          employeeName.trim() ||
          `${effectiveBadgeWallet.slice(0, 4)}…${effectiveBadgeWallet.slice(-4)}`;
        const stub = ensureMintedStubForChainBadge({
          wallet: effectiveBadgeWallet,
          assetId,
          mintNumber: parsedMint,
          employeeName: displayName,
          nftNetwork: env.nft.network,
        });
        if (!stub) {
          res.status(409).json({
            error:
              "This wallet already has a different badge linked in the office database. Contact support if this is wrong.",
          });
          return;
        }
        row = stub;
      }

      // v1 burner-aware ownership check:
      //   - regular mode: badgeWallet omitted, auth.wallet must equal row.wallet
      //   - burner mode:  badgeWallet pasted, must equal row.wallet (the original owner)
      if (row.wallet !== effectiveBadgeWallet) {
        res.status(403).json({
          error: "badge wallet does not match the recorded owner",
        });
        return;
      }

      const badgeAssetId = row.asset_id ?? assetId;

      // v1: no $PRINTRN burn for resync — Solana gas only.

      // v1: only ONE cNFT — the badge. We still upload the new AI hat-PFP
      // image (if any) so future resyncs can re-render the badge against
      // the most recent face, but we do NOT mint or update a PFP cNFT.
      const newImage = files?.image?.[0];
      let pfpImage: Buffer;
      let pfpMime = "image/png";
      let pfpImageUrl = row.pfp_image_url ?? "";

      if (newImage) {
        const hat = await resolveHatBuffer(undefined);
        if (!hat) throw new Error("Hat reference unavailable on the server");
        const result = await callPrintrn({
          image: {
            data: newImage.buffer,
            mime: newImage.mimetype || "image/png",
          },
          hat,
        });
        if (!result) throw new Error("Gemini returned no image");
        pfpImage = result.data;
        pfpMime = result.mime;
        const pfpUploaded = await getStorageProvider().upload({
          data: pfpImage,
          mime: pfpMime,
          fileName: `${row.id}-pfp-resync-${Date.now()}.png`,
        });
        pfpImageUrl = pfpUploaded.url;
      } else {
        if (!pfpImageUrl) {
          throw new Error("No stored PFP image to resync from; upload a new image");
        }
        const downloaded = await downloadImage(pfpImageUrl);
        pfpImage = downloaded.data;
        pfpMime = downloaded.mime;
      }

      // Recompute traits from the BADGE wallet (owner), never the signer.
      const [holdings, supplyUi, burnedUi] = await Promise.all([
        getHoldings(row.wallet),
        getPrintrnSupplyUi(),
        totalBurnedByWalletUi(row.wallet),
      ]);
      const partialTraits = buildBadgeTraits({
        wallet: row.wallet,
        employeeName: employeeName || row.employee_name || row.wallet,
        holdings,
        supplyUi,
        burnedUi,
      });
      const title = partialTraits.fired
        ? "TERMINATED"
        : await generateBadgeTitle({
            departmentScore: partialTraits.departmentScore,
            clearanceLevel: partialTraits.clearanceLevel,
            burnStatus: partialTraits.burnStatus,
            burnStatusLevel: partialTraits.burnStatusLevel,
            walletShortHash: row.wallet.slice(0, 6),
          });
      const badgeTraits = {
        ...partialTraits,
        title,
        ...(row.mint_number != null ? { mintNumber: row.mint_number } : {}),
      };
      const badgeImage = await renderBadgePng({
        pfpImage,
        pfpMime,
        mintId: row.id,
        mintNumber: row.mint_number ?? undefined,
        traits: badgeTraits,
      });
      const badgeUploaded = await getStorageProvider().upload({
        data: badgeImage,
        mime: "image/png",
        fileName: `${row.id}-badge-resync-${Date.now()}.png`,
      });
      const badgeAttributes = badgeAttributesFor({
        traits: badgeTraits,
        badgeWallet: row.wallet,
        resyncPayer: auth.wallet,
      });
      const resyncEdition =
        row.mint_number != null ? String(row.mint_number) : row.id.slice(0, 6);
      const badgeName = badgeDisplayName(resyncEdition);
      const badgeMetadata = await uploadNftMetadata({
        id: `${row.id}-badge-resync-${Date.now()}`,
        kind: "badge",
        name: badgeName,
        description: badgeDescriptionResync(),
        imageUrl: badgeUploaded.url,
        attributes: badgeAttributes,
      });
      const badgeUpdate = await updateCompressedNft({
        assetId: badgeAssetId,
        ownerWallet: row.wallet,
        metadataUri: badgeMetadata.url,
      });

      recordResync({
        id: row.id,
        fired: badgeTraits.fired,
        departmentScore: badgeTraits.departmentScore,
        clearanceLevel: badgeTraits.clearanceLevel,
        clearancePercent: badgeTraits.clearancePercent,
        badgeTitle: badgeTraits.title,
        pinataFileId: badgeUploaded.pinataFileId ?? null,
        cid: badgeUploaded.ipfsHash ?? null,
        imageUrl: badgeUploaded.url,
        badgeMetadataUrl: badgeMetadata.url,
        pfpImageUrl,
        pfpMetadataUrl: null,
        lastResyncSignature: badgeUpdate.signature,
      });

      res.json({
        ok: true,
        assetId: badgeAssetId,
        badgeUpdateSignature: badgeUpdate.signature,
        imageUrl: badgeUploaded.url,
        pfpImageUrl,
        badgeMetadataUrl: badgeMetadata.url,
        badgeTraits,
        badgeWallet: row.wallet,
        resyncPayer: auth.wallet,
      });
    } catch (err) {
      res.status(500).json({ error: errorMessage(err) });
    }
  },
);

app.get("/api/admin/orphans", (req, res) => {
  if (!isAdmin(req)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  const olderThanMs = Number(req.query.olderThanMs ?? 24 * 60 * 60 * 1000);
  res.json({ orphans: findOrphans(olderThanMs) });
});

app.get("/api/admin/staking-indexer/status", (req, res) => {
  if (!isAdmin(req)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  res.json(indexerStatus());
});

app.post("/api/admin/staking-indexer/run", async (req, res) => {
  if (!isAdmin(req)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    const result = await runStakingIndexerOnce();
    res.json({ ok: true, ...result, status: indexerStatus() });
  } catch (err) {
    res.status(500).json({ error: errorMessage(err) });
  }
});

app.get("/api/admin/x-mention-indexer/status", (req, res) => {
  if (!isAdmin(req)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  const eff = getEffectiveXMentionIndexerConfig();
  res.json({
    ...xMentionIndexerStatus(),
    enabled: env.xMentionIndexer.enabled,
    authMode: xMentionIndexerAuthMode(),
    hasBearerEnv: Boolean(env.xMentionIndexer.bearerToken),
    hasApiKey: Boolean(env.xMentionIndexer.apiKey),
    intervalMs: env.xMentionIndexer.intervalMs,
    runOnStartup: env.xMentionIndexer.runOnStartup,
    autoSchedule: env.xMentionIndexer.autoSchedule,
    searchQuery: eff.searchQuery,
    minAuthorTweetCount: eff.minAuthorTweetCount,
    minAuthorFollowers: eff.minAuthorFollowers,
    requireAuthorFollowsTarget: eff.requireAuthorFollowsTarget,
    followTargetUsername: eff.followTargetUsername,
    followersPagesPerRun: eff.followersPagesPerRun,
    followersMaxResults: eff.followersMaxResults,
    followerAllowlistCount: countXFollowerIds(),
    envSearchQuery: env.xMentionIndexer.searchQuery,
    envMinAuthorTweetCount: env.xMentionIndexer.minAuthorTweetCount,
    envMinAuthorFollowers: env.xMentionIndexer.minAuthorFollowers,
  });
});

app.post("/api/admin/x-mention-indexer/run", async (req, res) => {
  if (!isAdmin(req)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    const result = await runXMentionIndexOnce();
    res.json({ ...result, status: xMentionIndexerStatus() });
  } catch (err) {
    res.status(500).json({ error: errorMessage(err) });
  }
});

app.get("/api/admin/x-eco-bot/status", (req, res) => {
  if (!isAdmin(req)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  res.json(xEcoBotStatus());
});

app.post("/api/admin/x-eco-bot/auth/start", (req, res) => {
  if (!isAdmin(req)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    res.json(createXEcoBotAuthStart());
  } catch (err) {
    res.status(500).json({ error: errorMessage(err) });
  }
});

app.post("/api/admin/x-eco-bot/gainers/run", async (req, res) => {
  if (!isAdmin(req)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    const result = await runXEcoGainersOnce();
    res.json({ ...result, status: xEcoBotStatus() });
  } catch (err) {
    res.status(500).json({ error: errorMessage(err) });
  }
});

app.patch("/api/admin/x-eco-bot/settings", (req, res) => {
  if (!isAdmin(req)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    const body = req.body ?? {};
    const result = updateXEcoBotSettings({
      minBuyUsd:
        body.minBuyUsd !== undefined ? Number(body.minBuyUsd) : undefined,
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: errorMessage(err) });
  }
});

app.post("/api/admin/x-eco-bot/helius/sync", async (req, res) => {
  if (!isAdmin(req)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    const result = await syncXEcoBotHeliusWebhook();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: errorMessage(err) });
  }
});

app.get("/api/admin/x-eco-bot/tokens", (req, res) => {
  if (!isAdmin(req)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  res.json({ tokens: listXEcoBotTokens(), status: xEcoBotStatus() });
});

app.post("/api/admin/x-eco-bot/tokens", (req, res) => {
  if (!isAdmin(req)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    const body = req.body ?? {};
    const tokens = upsertXEcoBotToken({
      symbol: String(body.symbol ?? ""),
      name: typeof body.name === "string" ? body.name : undefined,
      mint: String(body.mint ?? ""),
      chainId: typeof body.chainId === "string" ? body.chainId : undefined,
      cashtag: typeof body.cashtag === "string" ? body.cashtag : undefined,
      pairUrl: typeof body.pairUrl === "string" ? body.pairUrl : undefined,
      poolAccounts: Array.isArray(body.poolAccounts)
        ? body.poolAccounts.map((p: unknown) => String(p))
        : undefined,
    });
    res.json({ ok: true, tokens, status: xEcoBotStatus() });
  } catch (err) {
    res.status(400).json({ error: errorMessage(err) });
  }
});

app.delete("/api/admin/x-eco-bot/tokens/:mint", (req, res) => {
  if (!isAdmin(req)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    const tokens = removeXEcoBotToken(req.params.mint);
    res.json({ ok: true, tokens, status: xEcoBotStatus() });
  } catch (err) {
    res.status(400).json({ error: errorMessage(err) });
  }
});

app.post("/api/admin/unpin", async (req, res) => {
  if (!isAdmin(req)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  try {
    const { id } = req.body ?? {};
    if (typeof id !== "string") {
      res.status(400).json({ error: "id required" });
      return;
    }
    const row = findById(id);
    if (!row) {
      res.status(404).json({ error: "not found" });
      return;
    }
    if (row.status === "minted") {
      res.status(409).json({
        error: "refusing to unpin a minted NFT image",
        assetId: row.asset_id,
      });
      return;
    }
    const storage = getStorageProvider();
    if (!storage.delete) {
      res.status(400).json({ error: "current storage backend has no delete" });
      return;
    }
    await storage.delete({
      pinataFileId: row.pinata_file_id ?? undefined,
      fileName: row.file_name,
    });
    recordError({
      id,
      status: "failed",
      error: "manually unpinned",
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: errorMessage(err) });
  }
});

app.use("/mints", express.static(MINTS_DIR));

if (env.staticSiteDir) {
  const staticSiteDir = path.resolve(process.cwd(), env.staticSiteDir);
  app.use(express.static(staticSiteDir));
  console.log(`[printrn-api] also serving static site from ${staticSiteDir}`);
}

const httpServer = createServer(app);
attachVaultChat(httpServer);
attachOfficeRoom(httpServer);
httpServer.listen(env.port, () => {
  console.log(
    `[printrn-api] listening on http://127.0.0.1:${env.port}`,
  );
  console.log(`[printrn-api] mints written to ${MINTS_DIR}`);
  console.log(
    `[printrn-api] PRINTRN context: ${env.printrn.network} mint=${env.printrn.mint.toBase58()}`,
  );
  console.log(`[printrn-api] NFT mint network: ${env.nft.network}`);
  console.log(`[printrn-api] NFT mint fee payer: ${env.nft.mintFeePayer}`);
  if (env.stakingLeaderboardUpstream) {
    console.log(
      `[printrn-api] staking leaderboard proxied from ${env.stakingLeaderboardUpstream}`,
    );
  }
  startStakingIndexer();
  startXMentionIndexer();
  startXTopTweetVerifier();
  startXAiCuration();
  startXEcoBot();
});

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : "Unexpected error";
}

function parseAuth(req: Request): WalletSignInPayload {
  const body = req.body ?? {};
  return verifyWalletSignInPayload(body);
}

function parseAuthFromFormFile(file: Express.Multer.File | undefined): WalletSignInPayload {
  if (!file) throw new Error("Missing auth payload");
  return verifyWalletSignInPayload(JSON.parse(file.buffer.toString("utf8")));
}

function readOptionalFormText(file: Express.Multer.File | undefined): string {
  if (!file) return "";
  return file.buffer.toString("utf8").trim();
}

function readBadgeWallet(input: unknown, fallbackWallet: string): string {
  if (typeof input !== "string" || !input.trim()) return fallbackWallet;
  try {
    return new PublicKey(input.trim()).toBase58();
  } catch {
    throw new Error("Invalid badge wallet address");
  }
}

function badgeAttributesFor(input: {
  traits: BadgeTraits;
  badgeWallet: string;
  resyncPayer: string;
}): Array<{ trait_type: string; value: string }> {
  return [
    { trait_type: "Employee", value: input.traits.employeeName },
    { trait_type: "Department", value: "PRINTRN" },
    { trait_type: "Title", value: input.traits.title },
    {
      trait_type: "Department Score",
      value: formatDepartmentScoreLabel(input.traits.departmentScore),
    },
    {
      trait_type: "Clearance Level",
      value: String(input.traits.clearanceLevel),
    },
    {
      trait_type: "Clearance Percent",
      value: `${input.traits.clearancePercent.toFixed(3)}%`,
    },
    { trait_type: "Burn Status", value: input.traits.burnStatus },
    {
      trait_type: "Burn Status Level",
      value: String(input.traits.burnStatusLevel),
    },
    {
      trait_type: "Burn Status Percent",
      value: `${input.traits.burnStatusPercent.toFixed(3)}%`,
    },
    { trait_type: "Fired", value: input.traits.fired ? "YES" : "NO" },
    { trait_type: "Wallet PRINTRN", value: String(input.traits.walletPrintrn) },
    {
      trait_type: "Staked PRINTRN",
      value: String(input.traits.stakedPrintrn),
    },
    { trait_type: "Badge Wallet", value: input.badgeWallet },
    { trait_type: "Resync Payer", value: input.resyncPayer },
  ];
}

async function downloadImage(url: string): Promise<{ data: Buffer; mime: string }> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to download existing PFP (${res.status})`);
  }
  const contentType = res.headers.get("content-type") ?? "image/png";
  const ab = await res.arrayBuffer();
  return { data: Buffer.from(ab), mime: contentType };
}

function sweepPending(): void {
  const cutoff = Date.now() - PENDING_TTL_MS;
  for (const [id, entry] of PENDING_MINTS.entries()) {
    if (entry.createdAt < cutoff) PENDING_MINTS.delete(id);
  }
}

function isAdmin(req: Request): boolean {
  if (!env.adminToken) return false;
  const header = req.header("x-admin-token") ?? "";
  return header === env.adminToken;
}
