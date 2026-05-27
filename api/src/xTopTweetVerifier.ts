import { env } from "./env.js";
import {
  getIndexerState,
  getXMentionLeaderboard,
  listApprovedTweetIdsForHandle,
  revokeXMentionByTweetIdAndPenalize,
  setIndexerState,
} from "./db.js";
import { resolveBearerForSearch } from "./xMentionIndexer.js";

const STATE_LAST_RUN = "x_top_tweet_verifier:last_run";
const TWEETS_URL = "https://api.x.com/2/tweets";

let timer: NodeJS.Timeout | null = null;
let stopRequested = false;
let started = false;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function xTopTweetVerifierStatus(): { lastRunMs: number | null } {
  const last = getIndexerState(STATE_LAST_RUN);
  return { lastRunMs: last ? Number(last) : null };
}

async function resolveTweetStates(
  bearer: string,
  ids: string[],
  signal: AbortSignal,
): Promise<Map<string, "exists" | "missing" | "unknown">> {
  const state = new Map<string, "exists" | "missing" | "unknown">();
  for (const id of ids) state.set(id, "unknown");

  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const params = new URLSearchParams({
      ids: chunk.join(","),
      "tweet.fields": "id",
    });
    const url = `${TWEETS_URL}?${params.toString()}`;
    const res = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${bearer}`,
        "User-Agent": "printrn-api/x-top-tweet-verifier",
      },
      signal,
    });
    const text = await res.text();
    if (!res.ok) {
      console.warn(
        `[x-top-tweet-verifier] tweets lookup HTTP ${res.status}: ${text.slice(0, 240)}`,
      );
      await sleep(400);
      continue;
    }
    let json: { data?: Array<{ id?: string }> };
    try {
      json = JSON.parse(text) as { data?: Array<{ id?: string }> };
    } catch {
      await sleep(400);
      continue;
    }

    const found = new Set<string>();
    for (const row of json.data ?? []) {
      if (row.id) found.add(row.id);
    }
    for (const id of chunk) {
      state.set(id, found.has(id) ? "exists" : "missing");
    }
    await sleep(250);
  }

  return state;
}

export async function runXTopTweetVerifyOnce(): Promise<{
  ok: boolean;
  checkedHandles: number;
  checkedTweetIds: number;
  revoked: number;
  error?: string;
}> {
  if (!env.xTopTweetVerifier.enabled) {
    return {
      ok: false,
      checkedHandles: 0,
      checkedTweetIds: 0,
      revoked: 0,
      error:
        "X top tweet verifier disabled; set X_TOP_TWEET_VERIFIER_ENABLED=true to run",
    };
  }
  const canAuth =
    (env.xMentionIndexer.apiKey && env.xMentionIndexer.apiSecret) ||
    Boolean(env.xMentionIndexer.bearerToken);
  if (!canAuth) {
    return {
      ok: false,
      checkedHandles: 0,
      checkedTweetIds: 0,
      revoked: 0,
      error: "missing X credentials",
    };
  }

  const bearer = await resolveBearerForSearch();
  if (!bearer) {
    return {
      ok: false,
      checkedHandles: 0,
      checkedTweetIds: 0,
      revoked: 0,
      error: "no bearer token",
    };
  }

  const topN = env.xTopTweetVerifier.topHandles;
  const perH = env.xTopTweetVerifier.tweetsPerHandle;
  const rows = getXMentionLeaderboard(Math.max(topN, 1), {
    skipAiReorder: true,
  });
  const handles = rows.slice(0, topN).map((r) => r.handle_lower);
  const ids: string[] = [];
  for (const h of handles) {
    ids.push(...listApprovedTweetIdsForHandle(h, perH));
  }
  const unique = [...new Set(ids)];
  let revoked = 0;

  try {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 120_000);
    try {
      const states = await resolveTweetStates(bearer, unique, ac.signal);
      for (const tid of unique) {
        if (states.get(tid) !== "missing") continue;
        const r = revokeXMentionByTweetIdAndPenalize(tid);
        if (r.didRevoke) revoked += 1;
      }
    } finally {
      clearTimeout(t);
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    setIndexerState(STATE_LAST_RUN, String(Date.now()));
    return {
      ok: false,
      checkedHandles: handles.length,
      checkedTweetIds: unique.length,
      revoked,
      error: msg,
    };
  }

  setIndexerState(STATE_LAST_RUN, String(Date.now()));
  console.log(
    `[x-top-tweet-verifier] ok handles=${handles.length} tweetIds=${unique.length} revoked=${revoked}`,
  );
  return {
    ok: true,
    checkedHandles: handles.length,
    checkedTweetIds: unique.length,
    revoked,
  };
}

async function tick(): Promise<void> {
  if (stopRequested) return;
  try {
    await runXTopTweetVerifyOnce();
  } catch (e) {
    console.warn("[x-top-tweet-verifier] tick failed:", e);
  }
  if (stopRequested) return;
  timer = setTimeout(() => {
    void tick();
  }, env.xTopTweetVerifier.intervalMs);
}

export function startXTopTweetVerifier(): void {
  const canAuth =
    (env.xMentionIndexer.apiKey && env.xMentionIndexer.apiSecret) ||
    Boolean(env.xMentionIndexer.bearerToken);
  if (!env.xTopTweetVerifier.enabled || !canAuth) {
    console.log(
      "[x-top-tweet-verifier] disabled (set X credentials; X_TOP_TWEET_VERIFIER_ENABLED=true)",
    );
    return;
  }
  if (started) return;
  started = true;
  if (!env.xTopTweetVerifier.autoSchedule) {
    console.log(
      "[x-top-tweet-verifier] auto schedule off (default). Set X_TOP_TWEET_VERIFIER_AUTO_SCHEDULE=true for periodic checks, or run from admin dashboard.",
    );
    return;
  }
  const hrs = (env.xTopTweetVerifier.intervalMs / 3_600_000).toFixed(2);
  console.log(
    `[x-top-tweet-verifier] starting interval=${hrs}h topHandles=${env.xTopTweetVerifier.topHandles} tweetsPerHandle=${env.xTopTweetVerifier.tweetsPerHandle}`,
  );
  timer = setTimeout(() => {
    void tick();
  }, 15_000);
}

export function stopXTopTweetVerifier(): void {
  stopRequested = true;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}
