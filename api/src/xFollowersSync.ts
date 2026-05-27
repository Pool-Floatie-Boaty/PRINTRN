import {
  getIndexerState,
  setIndexerState,
  upsertXFollowerIds,
} from "./db.js";

const STATE_CACHE_UN = "x_followers:cache_username";
const STATE_TARGET_ID = "x_followers:cache_target_id";
const STATE_CURSOR = "x_followers:pagination_token";

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

interface ByUsernameResponse {
  data?: { id: string };
  errors?: { message?: string }[];
}

interface FollowersResponse {
  data?: { id: string }[];
  meta?: { next_token?: string; result_count?: number };
  errors?: { message?: string }[];
}

async function fetchTargetUserId(
  bearer: string,
  username: string,
  signal: AbortSignal,
): Promise<string | null> {
  const want = username.trim().replace(/^@+/, "").toLowerCase();
  if (!want) return null;
  const cachedUn = getIndexerState(STATE_CACHE_UN);
  const cachedId = getIndexerState(STATE_TARGET_ID);
  if (cachedUn === want && cachedId && /^\d+$/.test(cachedId)) {
    return cachedId;
  }
  const url = `https://api.x.com/2/users/by/username/${encodeURIComponent(
    want,
  )}?user.fields=id`;
  const res = await fetch(url, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${bearer}`,
      "User-Agent": "printrn-api/x-followers-sync",
    },
    signal,
  });
  const text = await res.text();
  if (!res.ok) {
    console.warn(
      `[x-followers-sync] by/username HTTP ${res.status}: ${text.slice(0, 220)}`,
    );
    return null;
  }
  let json: ByUsernameResponse;
  try {
    json = JSON.parse(text) as ByUsernameResponse;
  } catch {
    return null;
  }
  const id = json.data?.id;
  if (!id || !/^\d+$/.test(id)) {
    console.warn(`[x-followers-sync] unexpected by/username payload for @${want}`);
    return null;
  }
  setIndexerState(STATE_CACHE_UN, want);
  setIndexerState(STATE_TARGET_ID, id);
  setIndexerState(STATE_CURSOR, "");
  return id;
}

/**
 * Pull a few pages of @username followers into `x_follower_ids` (upsert).
 * Uses the same app-only bearer as search. Does not shrink Recent Search cost;
 * it enables cheap local filtering before `/2/users` metrics calls.
 */
export async function syncFollowerAllowlistPages(input: {
  bearer: string;
  username: string;
  maxPages: number;
  maxResults: number;
  signal: AbortSignal;
}): Promise<{ pages: number; upserted: number; error?: string }> {
  const maxPages = Math.max(0, Math.min(15, Math.floor(input.maxPages)));
  if (maxPages === 0) return { pages: 0, upserted: 0 };

  const targetId = await fetchTargetUserId(
    input.bearer,
    input.username,
    input.signal,
  );
  if (!targetId) {
    return { pages: 0, upserted: 0, error: "could not resolve follow target user id" };
  }

  let pages = 0;
  let upserted = 0;
  let cursor = getIndexerState(STATE_CURSOR) ?? "";

  for (let p = 0; p < maxPages; p++) {
    const params = new URLSearchParams({
      max_results: String(
        Math.max(10, Math.min(1000, Math.floor(input.maxResults))),
      ),
      "user.fields": "id",
    });
    if (cursor) params.set("pagination_token", cursor);

    const url = `https://api.x.com/2/users/${encodeURIComponent(
      targetId,
    )}/followers?${params.toString()}`;

    const res = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${input.bearer}`,
        "User-Agent": "printrn-api/x-followers-sync",
      },
      signal: input.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      console.warn(
        `[x-followers-sync] followers HTTP ${res.status}: ${text.slice(0, 220)}`,
      );
      return {
        pages,
        upserted,
        error: `followers HTTP ${res.status}`,
      };
    }
    let json: FollowersResponse;
    try {
      json = JSON.parse(text) as FollowersResponse;
    } catch {
      return { pages, upserted, error: "followers non-JSON" };
    }
    if (json.errors?.length) {
      const msg = json.errors.map((e) => e.message ?? "err").join("; ");
      console.warn(`[x-followers-sync] followers errors: ${msg}`);
      return { pages, upserted, error: msg };
    }

    const ids = (json.data ?? [])
      .map((u) => u.id)
      .filter((id): id is string => Boolean(id && /^\d+$/.test(id)));
    if (ids.length) {
      upsertXFollowerIds(ids);
      upserted += ids.length;
    }
    pages += 1;

    const next = json.meta?.next_token;
    if (typeof next === "string" && next.length > 0) {
      cursor = next;
      setIndexerState(STATE_CURSOR, cursor);
    } else {
      cursor = "";
      setIndexerState(STATE_CURSOR, "");
    }

    if (!next) break;
    await sleep(450);
  }

  return { pages, upserted };
}
