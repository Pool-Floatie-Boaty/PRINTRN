import { env, rpcUrl } from "./env.js";
import { parseBadgeEditionFromMetadataName } from "./nftBranding.js";

const DAS_CACHE_TTL_MS = 45_000;
const dasCache = new Map<string, { t: number; assetIds: string[] }>();

type JsonRecord = Record<string, unknown>;

function isCompressedAsset(item: JsonRecord): boolean {
  const c = item.compression as { compressed?: boolean } | undefined;
  return Boolean(c?.compressed);
}

function collectionKeyFromAsset(item: JsonRecord): string | null {
  const content = item.content as JsonRecord | undefined;
  const metadata = content?.metadata as JsonRecord | undefined;
  const col = metadata?.collection as { key?: string } | undefined;
  if (typeof col?.key === "string" && col.key.length > 0) return col.key;
  const grouping = item.grouping as
    | { group_key?: string; group_value?: string }
    | undefined;
  if (
    grouping?.group_key === "collection" &&
    typeof grouping?.group_value === "string"
  ) {
    return grouping.group_value;
  }
  return null;
}

/** Bubblegum leaf tree account from Helius DAS (field name varies by RPC version). */
function dasTreeIdFromItem(item: JsonRecord): string | null {
  const c = item.compression as Record<string, unknown> | undefined;
  if (!c) return null;
  for (const key of ["tree", "merkle_tree", "merkleTree"]) {
    const v = c[key];
    if (typeof v === "string" && v.length > 0) return v;
  }
  return null;
}

function normalizeMetadataSymbol(sym: string): string {
  return sym.replace(/\0/g, "").trim().toUpperCase();
}

/**
 * When DAS omits or mis-reports `collection`, still recognize our badge by
 * on-chain name `#edition` + configured symbol (Bubblegum metadata).
 */
function compressedBadgeLooksLikeOurs(item: JsonRecord): boolean {
  const content = item.content as JsonRecord | undefined;
  const metadata = content?.metadata as JsonRecord | undefined;
  const name = metadata?.name;
  if (typeof name !== "string") return false;
  if (parseBadgeEditionFromMetadataName(name) == null) return false;
  const sym = metadata?.symbol;
  if (typeof sym !== "string") return false;
  return normalizeMetadataSymbol(sym) === env.nft.badgeSymbol.toUpperCase();
}

/**
 * Compressed NFTs in our configured collection owned by `ownerWallet`
 * (Helius DAS). Used when SQLite is out of sync with the chain (e.g. dev
 * reset) so we still enforce one badge and surface Update badge in the UI.
 */
export async function listCompressedBadgeAssetIdsForWallet(
  ownerWallet: string,
): Promise<string[]> {
  const collectionMint = env.nft.collectionMint?.toBase58() ?? null;
  const configuredTree = env.nft.merkleTree?.toBase58() ?? null;
  if (!collectionMint && !configuredTree) {
    return [];
  }
  const cacheKey = `${ownerWallet}:col:${collectionMint ?? ""}:tree:${configuredTree ?? ""}`;
  const hit = dasCache.get(cacheKey);
  if (hit && Date.now() - hit.t < DAS_CACHE_TTL_MS) {
    return hit.assetIds;
  }

  const url = rpcUrl(env.nft.network);
  let assetIds: string[] = [];
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "printrn-das-owner-badges",
        method: "getAssetsByOwner",
        params: {
          ownerAddress: ownerWallet,
          page: 1,
          limit: 1000,
          displayOptions: { showFungible: false },
        },
      }),
    });
    if (!res.ok) {
      console.warn(
        "[printrn] Helius getAssetsByOwner HTTP",
        res.status,
        await res.text().catch(() => ""),
      );
      return [];
    }
    const payload = (await res.json()) as {
      error?: { message?: string };
      result?: { items?: JsonRecord[] };
    };
    if (payload.error) {
      console.warn(
        "[printrn] Helius getAssetsByOwner error",
        payload.error.message ?? payload.error,
      );
      return [];
    }
    const items = payload.result?.items ?? [];
    for (const raw of items) {
      const item = raw as JsonRecord;
      if (!isCompressedAsset(item)) continue;
      const id = typeof item.id === "string" ? item.id : null;
      if (!id) continue;

      const ck = collectionKeyFromAsset(item);
      const treeId = dasTreeIdFromItem(item);
      const matchesCollection =
        Boolean(collectionMint) && ck === collectionMint;
      const matchesTree =
        Boolean(configuredTree) && treeId === configuredTree;
      const matchesHeuristic =
        !matchesCollection &&
        !matchesTree &&
        compressedBadgeLooksLikeOurs(item);

      if (!matchesCollection && !matchesTree && !matchesHeuristic) continue;
      assetIds.push(id);
    }
  } catch (err) {
    console.warn("[printrn] getAssetsByOwner failed", err);
    return [];
  }

  // Do not cache empty results: right after a mint, DAS can briefly return
  // nothing; caching [] for 45s blocked office recovery / resync-status.
  if (assetIds.length > 0) {
    dasCache.set(cacheKey, { t: Date.now(), assetIds });
  }
  return assetIds;
}

export async function walletHasOnChainPrintrnBadge(
  ownerWallet: string,
): Promise<boolean> {
  const ids = await listCompressedBadgeAssetIdsForWallet(ownerWallet);
  return ids.length > 0;
}

/** DAS `getAsset` — read metadata for edition / holder detection when SQLite lags. */
export async function fetchDasAsset(
  assetId: string,
): Promise<JsonRecord | null> {
  const url = rpcUrl(env.nft.network);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "printrn-das-get-asset",
        method: "getAsset",
        params: { id: assetId },
      }),
    });
    if (!res.ok) return null;
    const payload = (await res.json()) as {
      error?: unknown;
      result?: JsonRecord;
    };
    if (payload.error) return null;
    return payload.result ?? null;
  } catch {
    return null;
  }
}

export function dasMetadataName(asset: JsonRecord | null): string | null {
  if (!asset) return null;
  const content = asset.content as JsonRecord | undefined;
  const metadata = content?.metadata as JsonRecord | undefined;
  const name = metadata?.name;
  return typeof name === "string" ? name : null;
}
