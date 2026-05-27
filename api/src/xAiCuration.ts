import crypto from "node:crypto";
import { env } from "./env.js";
import {
  getLastAiCurationRun,
  insertAiCurationRun,
  listApprovedMentionsForAiCuration,
  setParticipantAiQuarantine,
} from "./db.js";
import { geminiGenerateText } from "./gemini.js";

let timer: NodeJS.Timeout | null = null;
let stopRequested = false;
let started = false;

function extractJsonObject(raw: string): string {
  const t = raw.trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) return fence[1].trim();
  const i = t.indexOf("{");
  const j = t.lastIndexOf("}");
  if (i >= 0 && j > i) return t.slice(i, j + 1);
  return t;
}

export async function runXAiCurationOnce(): Promise<{
  ok: boolean;
  tweetsConsidered: number;
  flagged: number;
  error?: string;
}> {
  const runId = crypto.randomUUID();
  const createdAt = Date.now();
  const model = env.gemini.textModel;
  if (!env.gemini.apiKey?.trim()) {
    insertAiCurationRun({
      id: runId,
      createdAt,
      finishedAt: Date.now(),
      model,
      tweetsConsidered: 0,
      flaggedCount: 0,
      error: "GEMINI_API_KEY not set",
      summary: null,
    });
    return {
      ok: false,
      tweetsConsidered: 0,
      flagged: 0,
      error: "GEMINI_API_KEY not set",
    };
  }
  const rows = listApprovedMentionsForAiCuration(env.xAiCuration.maxTweetsPerRun);
  if (rows.length === 0) {
    insertAiCurationRun({
      id: runId,
      createdAt,
      finishedAt: Date.now(),
      model,
      tweetsConsidered: 0,
      flaggedCount: 0,
      error: null,
      summary: "no tweets to review",
    });
    return { ok: true, tweetsConsidered: 0, flagged: 0 };
  }

  const lines = rows.map((r) =>
    JSON.stringify({
      tweet_id: r.tweet_id,
      handle_lower: r.handle_lower,
      text: (r.text_preview ?? "").slice(0, 480),
    }),
  );
  const prompt = [
    "You review X (Twitter) shoutouts for a $PRINTRN / @printrintrn Solana memecoin community contest.",
    "Each input line is one JSON object: tweet_id, handle_lower, text excerpt.",
    "Flag ONLY accounts that appear DUBIOUS for sybil / spam / fake engagement (copy-paste farms, obvious bots, unrelated spam, coordinated low-effort posts).",
    "Do NOT flag genuine enthusiastic supporters, even if repetitive.",
    'Output ONLY valid JSON with this exact shape: {"dubious":[{"handle_lower":"lowercase","reason":"one short sentence"}]}',
    "Use lowercase handle_lower matching the input. If nobody is dubious, output {\"dubious\":[]}.",
    "No markdown, no commentary before or after the JSON.",
    "",
    "DATA_LINES:",
    ...lines,
  ].join("\n");

  let rawOut = "";
  try {
    rawOut = await geminiGenerateText({
      prompt,
      maxOutputTokens: 8192,
      temperature: 0.15,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    insertAiCurationRun({
      id: runId,
      createdAt,
      finishedAt: Date.now(),
      model,
      tweetsConsidered: rows.length,
      flaggedCount: 0,
      error: msg,
      summary: null,
    });
    return { ok: false, tweetsConsidered: rows.length, flagged: 0, error: msg };
  }

  let flagged = 0;
  let parseErr: string | null = null;
  try {
    const jsonText = extractJsonObject(rawOut);
    const parsed = JSON.parse(jsonText) as {
      dubious?: Array<{ handle_lower?: string; reason?: string }>;
    };
    const dub = Array.isArray(parsed.dubious) ? parsed.dubious : [];
    const seen = new Set<string>();
    for (const d of dub) {
      const h =
        typeof d.handle_lower === "string"
          ? d.handle_lower.trim().toLowerCase()
          : "";
      if (!/^[a-z0-9_]{1,15}$/.test(h) || seen.has(h)) continue;
      seen.add(h);
      const reason =
        typeof d.reason === "string" && d.reason.trim()
          ? d.reason.trim()
          : "dubious pattern";
      try {
        setParticipantAiQuarantine({ handle: h, reason });
        flagged += 1;
      } catch {
        /* invalid handle from model */
      }
    }
  } catch (e) {
    parseErr = e instanceof Error ? e.message : String(e);
  }

  insertAiCurationRun({
    id: runId,
    createdAt,
    finishedAt: Date.now(),
    model,
    tweetsConsidered: rows.length,
    flaggedCount: flagged,
    error: parseErr,
    summary: parseErr ? rawOut.slice(0, 4000) : `flagged ${flagged} handle(s)`,
  });

  if (parseErr) {
    return {
      ok: false,
      tweetsConsidered: rows.length,
      flagged,
      error: `JSON parse: ${parseErr}`,
    };
  }
  console.log(
    `[x-ai-curation] ok tweets=${rows.length} flagged=${flagged} run=${runId}`,
  );
  return { ok: true, tweetsConsidered: rows.length, flagged };
}

async function tick(): Promise<void> {
  if (stopRequested) return;
  try {
    await runXAiCurationOnce();
  } catch (e) {
    console.warn("[x-ai-curation] tick failed:", e);
  }
  if (stopRequested) return;
  timer = setTimeout(() => {
    void tick();
  }, env.xAiCuration.intervalMs);
}

export function xAiCurationStatus(): {
  lastRun: ReturnType<typeof getLastAiCurationRun>;
} {
  return { lastRun: getLastAiCurationRun() };
}

export function startXAiCuration(): void {
  if (!env.gemini.apiKey) {
    console.log("[x-ai-curation] skipped (no GEMINI_API_KEY)");
    return;
  }
  if (!env.xAiCuration.autoSchedule) {
    console.log(
      "[x-ai-curation] auto schedule off (default). Run from admin dashboard or set X_AI_CURATION_AUTO_SCHEDULE=true.",
    );
    return;
  }
  if (started) return;
  started = true;
  const hrs = (env.xAiCuration.intervalMs / 3_600_000).toFixed(2);
  console.log(
    `[x-ai-curation] starting interval=${hrs}h maxTweets=${env.xAiCuration.maxTweetsPerRun}`,
  );
  timer = setTimeout(() => {
    void tick();
  }, 60_000);
}

export function stopXAiCuration(): void {
  stopRequested = true;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}
