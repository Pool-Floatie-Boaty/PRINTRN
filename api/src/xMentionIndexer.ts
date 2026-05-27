import { env } from "./env.js";
import {
  getIndexerState,
  getRuntimeConfigValue,
  hasXFollowerId,
  insertXMentionEntry,
  setIndexerState,
  textMentionsPrintrn,
} from "./db.js";
import { syncFollowerAllowlistPages } from "./xFollowersSync.js";

const STATE_SINCE_ID = "x_mention_indexer:since_id";
const STATE_LAST_RUN = "x_mention_indexer:last_run";

const SEARCH_URL = "https://api.x.com/2/tweets/search/recent";
const USERS_LOOKUP_URL = "https://api.x.com/2/users";
const OAUTH_TOKEN_URLS = [
  "https://api.twitter.com/oauth2/token",
  "https://api.x.com/oauth2/token",
] as const;

let oauthCache: { access: string; expiresAt: number } | null = null;

let running = false;
let stopRequested = false;
let timer: NodeJS.Timeout | null = null;
let started = false;

interface XSearchTweet {
  id: string;
  text?: string;
  author_id?: string;
}

interface XSearchResponse {
  data?: XSearchTweet[];
  includes?: { users?: { id: string; username: string }[] };
  meta?: { next_token?: string; result_count?: number };
  errors?: { message?: string }[];
}

interface XUsersLookupResponse {
  data?: {
    id: string;
    profile_image_url?: string;
    public_metrics?: { tweet_count?: number; followers_count?: number };
  }[];
  errors?: { message?: string }[];
}

export interface EffectiveXMentionIndexerConfig {
  searchQuery: string;
  minAuthorTweetCount: number;
  minAuthorFollowers: number;
  maxPagesPerRun: number;
  requireAuthorFollowsTarget: boolean;
  followTargetUsername: string;
  followersPagesPerRun: number;
  followersMaxResults: number;
}

export function getEffectiveXMentionIndexerConfig(): EffectiveXMentionIndexerConfig {
  const rtInt = (key: string, fallback: number): number => {
    const raw = getRuntimeConfigValue(key);
    if (raw == null || String(raw).trim() === "") return fallback;
    const n = Math.floor(Number(raw));
    return Number.isFinite(n) ? n : fallback;
  };
  const qRaw = getRuntimeConfigValue("x_mention_search_query");
  const q =
    typeof qRaw === "string" && qRaw.trim().length > 0
      ? qRaw.trim().slice(0, 512)
      : env.xMentionIndexer.searchQuery;
  const rf = getRuntimeConfigValue("x_mention_require_author_follows");
  let requireAuthorFollows = env.xMentionIndexer.requireAuthorFollowsTarget;
  if (typeof rf === "string" && rf.trim() !== "") {
    requireAuthorFollows = ["1", "true", "yes", "on"].includes(
      rf.trim().toLowerCase(),
    );
  }
  return {
    searchQuery: q,
    minAuthorTweetCount: rtInt(
      "x_mention_min_author_tweets",
      env.xMentionIndexer.minAuthorTweetCount,
    ),
    minAuthorFollowers: rtInt(
      "x_mention_min_author_followers",
      env.xMentionIndexer.minAuthorFollowers,
    ),
    maxPagesPerRun: env.xMentionIndexer.maxPagesPerRun,
    requireAuthorFollowsTarget: requireAuthorFollows,
    followTargetUsername: env.xMentionIndexer.followTargetUsername,
    followersPagesPerRun: env.xMentionIndexer.followersPagesPerRun,
    followersMaxResults: env.xMentionIndexer.followersMaxResults,
  };
}

function authorPassesQuality(
  m: { tweet_count: number; followers_count: number },
  cfg: EffectiveXMentionIndexerConfig,
): boolean {
  if (m.tweet_count < cfg.minAuthorTweetCount) {
    return false;
  }
  if (
    cfg.minAuthorFollowers > 0 &&
    m.followers_count < cfg.minAuthorFollowers
  ) {
    return false;
  }
  return true;
}

/** Up to 100 user ids per request; returns best-effort map (missing = not credited). */
async function fetchAuthorMetricsByIds(
  bearerIn: string,
  authorIds: string[],
  signal: AbortSignal,
): Promise<
  Map<
    string,
    {
      tweet_count: number;
      followers_count: number;
      profile_image_url?: string;
    }
  >
> {
  const out = new Map<
    string,
    {
      tweet_count: number;
      followers_count: number;
      profile_image_url?: string;
    }
  >();
  const unique = [...new Set(authorIds.filter((id) => /^\d+$/.test(id)))];
  let bearer = bearerIn;

  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const params = new URLSearchParams({
      ids: chunk.join(","),
      "user.fields": "public_metrics,profile_image_url",
    });
    const url = `${USERS_LOOKUP_URL}?${params.toString()}`;
    let res = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${bearer}`,
        "User-Agent": "printrn-api/x-mention-indexer",
      },
      signal,
    });
    if (res.status === 401 && env.xMentionIndexer.apiKey && env.xMentionIndexer.apiSecret) {
      oauthCache = null;
      const b2 = await resolveBearerForSearch();
      if (b2) {
        bearer = b2;
        res = await fetch(url, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${bearer}`,
            "User-Agent": "printrn-api/x-mention-indexer",
          },
          signal,
        });
      }
    }
    const text = await res.text();
    if (!res.ok) {
      console.warn(
        `[x-mention-indexer] users/lookup HTTP ${res.status}: ${text.slice(0, 220)}`,
      );
      await sleep(200);
      continue;
    }
    let json: XUsersLookupResponse;
    try {
      json = JSON.parse(text) as XUsersLookupResponse;
    } catch {
      await sleep(200);
      continue;
    }
    if (json.errors?.length) {
      console.warn(
        `[x-mention-indexer] users/lookup errors:`,
        json.errors.map((e) => e.message).join("; "),
      );
      await sleep(200);
      continue;
    }
    for (const row of json.data ?? []) {
      const pm = row.public_metrics;
      const rawPfp =
        typeof row.profile_image_url === "string" &&
        row.profile_image_url.startsWith("http")
          ? row.profile_image_url
          : undefined;
      const pfp =
        rawPfp && rawPfp.startsWith("http://")
          ? `https://${rawPfp.slice("http://".length)}`
          : rawPfp;
      out.set(row.id, {
        tweet_count: Number(pm?.tweet_count ?? 0),
        followers_count: Number(pm?.followers_count ?? 0),
        profile_image_url: pfp,
      });
    }
    await sleep(200);
  }
  return out;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchApplicationOnlyToken(): Promise<{
  access: string;
  expiresIn: number;
} | null> {
  const key = env.xMentionIndexer.apiKey;
  const secret = env.xMentionIndexer.apiSecret;
  if (!key || !secret) return null;

  const enc = `${encodeURIComponent(key)}:${encodeURIComponent(secret)}`;
  const basic = Buffer.from(enc, "utf8").toString("base64");

  for (const ep of OAUTH_TOKEN_URLS) {
    try {
      const res = await fetch(ep, {
        method: "POST",
        headers: {
          Authorization: `Basic ${basic}`,
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
        },
        body: "grant_type=client_credentials",
      });
      const text = await res.text();
      if (!res.ok) {
        console.warn(
          `[x-mention-indexer] oauth2 ${ep} -> HTTP ${res.status}: ${text.slice(0, 280)}`,
        );
        continue;
      }
      const j = JSON.parse(text) as {
        access_token?: string;
        token_type?: string;
        expires_in?: number;
      };
      if (
        typeof j.access_token === "string" &&
        j.access_token.length > 0 &&
        String(j.token_type ?? "").toLowerCase() === "bearer"
      ) {
        const expiresIn = Number(j.expires_in ?? 7200);
        return { access: j.access_token, expiresIn };
      }
      console.warn(`[x-mention-indexer] oauth2 ${ep}: unexpected JSON shape`);
    } catch (e) {
      console.warn(`[x-mention-indexer] oauth2 ${ep} request failed:`, e);
    }
  }
  return null;
}

/** App-only Bearer: OAuth2 client_credentials when API key+secret set; else X_BEARER_TOKEN. */
export async function resolveBearerForSearch(): Promise<string | null> {
  const now = Date.now();
  if (oauthCache && oauthCache.expiresAt > now) {
    return oauthCache.access;
  }
  if (env.xMentionIndexer.apiKey && env.xMentionIndexer.apiSecret) {
    const tok = await fetchApplicationOnlyToken();
    if (tok) {
      const skewMs = 120_000;
      oauthCache = {
        access: tok.access,
        expiresAt: now + Math.max(300_000, tok.expiresIn * 1000 - skewMs),
      };
      return tok.access;
    }
  }
  if (env.xMentionIndexer.bearerToken) {
    return env.xMentionIndexer.bearerToken;
  }
  return null;
}

export function xMentionIndexerAuthMode(): "oauth2" | "bearer_env" | "none" {
  if (env.xMentionIndexer.apiKey && env.xMentionIndexer.apiSecret) {
    return "oauth2";
  }
  if (env.xMentionIndexer.bearerToken) return "bearer_env";
  return "none";
}

export function xMentionIndexerStatus(): {
  lastRunMs: number | null;
  sinceId: string | null;
} {
  const last = getIndexerState(STATE_LAST_RUN);
  const since = getIndexerState(STATE_SINCE_ID);
  return {
    lastRunMs: last ? Number(last) : null,
    sinceId: since,
  };
}

/**
 * One sweep: paginated recent search, insert new qualifying tweets (approved),
 * advance since_id to the newest tweet id seen on full success.
 */
export async function runXMentionIndexOnce(): Promise<{
  ok: boolean;
  inserted: number;
  scanned: number;
  pages: number;
  skippedLowAuthor: number;
  skippedNotFollower: number;
  error?: string;
}> {
  if (!env.xMentionIndexer.enabled) {
    return {
      ok: false,
      inserted: 0,
      scanned: 0,
      pages: 0,
      skippedLowAuthor: 0,
      skippedNotFollower: 0,
      error: "X mention indexer disabled; set X_MENTION_INDEXER_ENABLED=true to run",
    };
  }
  if (running) {
    return {
      ok: false,
      inserted: 0,
      scanned: 0,
      pages: 0,
      skippedLowAuthor: 0,
      skippedNotFollower: 0,
      error: "already running",
    };
  }
  running = true;
  const sinceStored = getIndexerState(STATE_SINCE_ID);
  let inserted = 0;
  let scanned = 0;
  let pages = 0;
  let skippedLowAuthor = 0;
  let skippedNotFollower = 0;
  let globalMax: bigint | null = sinceStored ? BigInt(sinceStored) : null;
  let nextToken: string | undefined;
  let fatal: string | undefined;

  try {
    let bearer = await resolveBearerForSearch();
    if (!bearer) {
      return {
        ok: false,
        inserted: 0,
        scanned: 0,
        pages: 0,
        skippedLowAuthor: 0,
        skippedNotFollower: 0,
        error: "missing X_API_KEY+X_API_SECRET or X_BEARER_TOKEN",
      };
    }

    const idxCfg = getEffectiveXMentionIndexerConfig();

    if (idxCfg.requireAuthorFollowsTarget && idxCfg.followersPagesPerRun > 0) {
      const syncCtrl = new AbortController();
      const syncTimer = setTimeout(() => syncCtrl.abort(), 75_000);
      try {
        const fr = await syncFollowerAllowlistPages({
          bearer,
          username: idxCfg.followTargetUsername,
          maxPages: idxCfg.followersPagesPerRun,
          maxResults: idxCfg.followersMaxResults,
          signal: syncCtrl.signal,
        });
        if (fr.error) {
          console.warn(`[x-mention-indexer] follower sync: ${fr.error}`);
        } else {
          console.log(
            `[x-mention-indexer] follower sync ok pages=${fr.pages} upserted=${fr.upserted}`,
          );
        }
      } finally {
        clearTimeout(syncTimer);
      }
    }
    while (pages < idxCfg.maxPagesPerRun) {
      const params = new URLSearchParams({
        query: idxCfg.searchQuery,
        max_results: "100",
        "tweet.fields": "author_id,created_at",
        expansions: "author_id",
        "user.fields": "username",
      });
      if (sinceStored && !nextToken) {
        params.set("since_id", sinceStored);
      }
      if (nextToken) {
        params.set("next_token", nextToken);
      }

      const url = `${SEARCH_URL}?${params.toString()}`;
      const ac = new AbortController();
      const t = setTimeout(() => ac.abort(), 45_000);
      let res: globalThis.Response;
      try {
        bearer = (await resolveBearerForSearch()) ?? bearer;
        res = await fetch(url, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${bearer}`,
            "User-Agent": "printrn-api/x-mention-indexer",
          },
          signal: ac.signal,
        });
        if (
          res.status === 401 &&
          env.xMentionIndexer.apiKey &&
          env.xMentionIndexer.apiSecret
        ) {
          oauthCache = null;
          const b2 = await resolveBearerForSearch();
          if (b2) {
            bearer = b2;
            res = await fetch(url, {
              method: "GET",
              headers: {
                Authorization: `Bearer ${bearer}`,
                "User-Agent": "printrn-api/x-mention-indexer",
              },
              signal: ac.signal,
            });
          }
        }
      } finally {
        clearTimeout(t);
      }

      const bodyText = await res.text();
      let json: XSearchResponse;
      try {
        json = JSON.parse(bodyText) as XSearchResponse;
      } catch {
        fatal = `non-JSON response (${res.status})`;
        break;
      }

      if (json.errors?.length) {
        fatal = json.errors.map((e) => e.message ?? "error").join("; ");
        break;
      }

      if (res.status === 429) {
        console.warn("[x-mention-indexer] rate limited (429); will retry next tick");
        fatal = "429 rate limited";
        break;
      }

      if (!res.ok) {
        fatal = `HTTP ${res.status}: ${bodyText.slice(0, 400)}`;
        break;
      }

      const tweets = json.data ?? [];
      if (tweets.length === 0) {
        break;
      }

      pages += 1;
      const users = json.includes?.users ?? [];
      const byAuthor = new Map<string, string>();
      for (const u of users) {
        if (u.id && u.username) byAuthor.set(u.id, u.username);
      }

      const pageAuthorIds = [
        ...new Set(
          tweets
            .map((tw) => tw.author_id)
            .filter((id): id is string => Boolean(id && /^\d+$/.test(id))),
        ),
      ];
      const metricsBearer = (await resolveBearerForSearch()) ?? bearer;
      const metricsAuthorIds = idxCfg.requireAuthorFollowsTarget
        ? pageAuthorIds.filter((aid) => hasXFollowerId(aid))
        : pageAuthorIds;
      const metricsMap = await fetchAuthorMetricsByIds(
        metricsBearer,
        metricsAuthorIds,
        ac.signal,
      );

      for (const tweet of tweets) {
        scanned += 1;
        const id = tweet.id;
        if (!/^\d{5,32}$/.test(id)) continue;
        const tid = BigInt(id);
        if (globalMax === null || tid > globalMax) globalMax = tid;

        const text = tweet.text ?? "";
        if (!textMentionsPrintrn(text)) continue;
        const authorId = tweet.author_id;
        if (!authorId) continue;
        const username = byAuthor.get(authorId);
        if (!username) continue;

        if (idxCfg.requireAuthorFollowsTarget && !hasXFollowerId(authorId)) {
          skippedNotFollower += 1;
          continue;
        }

        const m = metricsMap.get(authorId);
        if (!m || !authorPassesQuality(m, idxCfg)) {
          skippedLowAuthor += 1;
          continue;
        }

        const tweetUrl = `https://x.com/${encodeURIComponent(username)}/status/${id}`;
        try {
          insertXMentionEntry({
            handle: username,
            tweetId: id,
            tweetUrl,
            textPreview: text,
            points: 1,
            status: "approved",
            requirePrintrnInText: true,
            pfpUrl: m.profile_image_url ?? null,
            authorId,
          });
          inserted += 1;
        } catch (e) {
          if (!/UNIQUE constraint failed|blacklisted/i.test(String(e))) {
            throw e;
          }
        }
      }

      nextToken = json.meta?.next_token;
      if (!nextToken) break;

      await sleep(1100);
    }

    if (!fatal && globalMax !== null) {
      const prev = sinceStored ? BigInt(sinceStored) : 0n;
      if (globalMax > prev) {
        setIndexerState(STATE_SINCE_ID, globalMax.toString());
      }
    }

    setIndexerState(STATE_LAST_RUN, String(Date.now()));

    if (fatal) {
      console.warn(`[x-mention-indexer] sweep ended early: ${fatal}`);
    } else {
      console.log(
        `[x-mention-indexer] sweep ok pages=${pages} scanned=${scanned} inserted=${inserted} skippedLowAuthor=${skippedLowAuthor} skippedNotFollower=${skippedNotFollower} since_id=${getIndexerState(STATE_SINCE_ID) ?? "none"}`,
      );
    }

    return {
      ok: !fatal,
      inserted,
      scanned,
      pages,
      skippedLowAuthor,
      skippedNotFollower,
      error: fatal,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn("[x-mention-indexer] sweep failed:", err);
    setIndexerState(STATE_LAST_RUN, String(Date.now()));
    return {
      ok: false,
      inserted,
      scanned,
      pages,
      skippedLowAuthor,
      skippedNotFollower,
      error: msg,
    };
  } finally {
    running = false;
  }
}

async function tick(): Promise<void> {
  if (stopRequested) return;
  try {
    await runXMentionIndexOnce();
  } catch (err) {
    console.warn("[x-mention-indexer] tick failed:", err);
  }
  if (stopRequested) return;
  timer = setTimeout(() => {
    void tick();
  }, env.xMentionIndexer.intervalMs);
}

export function startXMentionIndexer(): void {
  const canAuth =
    (env.xMentionIndexer.apiKey && env.xMentionIndexer.apiSecret) ||
    Boolean(env.xMentionIndexer.bearerToken);
  if (!env.xMentionIndexer.enabled || !canAuth) {
    console.log(
      "[x-mention-indexer] disabled (set X_API_KEY + X_API_SECRET or X_BEARER_TOKEN; X_MENTION_INDEXER_ENABLED=true)",
    );
    return;
  }
  if (started) return;
  started = true;
  if (!env.xMentionIndexer.autoSchedule) {
    console.log(
      "[x-mention-indexer] auto schedule off (default). Set X_MENTION_INDEXER_AUTO_SCHEDULE=true for interval + optional startup. Run Recent Search from admin dashboard only.",
    );
    return;
  }
  const hrs = (env.xMentionIndexer.intervalMs / 3_600_000).toFixed(2);
  const mode = xMentionIndexerAuthMode();
  console.log(
    `[x-mention-indexer] auto schedule on; auth=${mode} interval=${hrs}h maxPages=${env.xMentionIndexer.maxPagesPerRun} startup=${env.xMentionIndexer.runOnStartup}`,
  );
  if (env.xMentionIndexer.runOnStartup) {
    void tick();
  } else {
    timer = setTimeout(() => {
      void tick();
    }, env.xMentionIndexer.intervalMs);
  }
}

export function stopXMentionIndexer(): void {
  stopRequested = true;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}
