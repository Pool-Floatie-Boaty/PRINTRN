import { env } from "./env.js";

export interface InlinePart {
  data: Buffer;
  mime: string;
}

export interface PrintrnResult {
  data: Buffer;
  mime: string;
}

const PROMPT = [
  "Edit the uploaded subject image using the hat reference image.",
  "Place the exact white PRINTRN hat from the reference image onto the main person's or character's head.",
  "Preserve the subject's face, expression, identity, background, and art style.",
  "Scale, rotate, and position the hat naturally for the head angle.",
  "Do not redraw or change the text on the hat. Keep PRINTRN legible.",
  "Return only the edited image.",
].join(" ");

export async function callPrintrn(input: {
  image: InlinePart;
  hat: InlinePart;
}): Promise<PrintrnResult | null> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${env.gemini.imageModel}:generateContent?key=${env.gemini.apiKey}`;

  const body = {
    contents: [
      {
        role: "user",
        parts: [
          { text: PROMPT },
          {
            inlineData: {
              mimeType: input.image.mime,
              data: input.image.data.toString("base64"),
            },
          },
          {
            inlineData: {
              mimeType: input.hat.mime,
              data: input.hat.data.toString("base64"),
            },
          },
        ],
      },
    ],
    generationConfig: { responseModalities: ["IMAGE"] },
  };

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(
      `Gemini ${res.status}: ${text.slice(0, 500) || res.statusText}`,
    );
  }

  const payload = (await res.json()) as GeminiResponse;
  const part = payload.candidates
    ?.flatMap((c) => c.content?.parts ?? [])
    .find((p) => p.inlineData?.data);

  if (!part?.inlineData?.data) return null;
  return {
    data: Buffer.from(part.inlineData.data, "base64"),
    mime: part.inlineData.mimeType ?? "image/png",
  };
}

export async function resolveHatBuffer(
  uploaded: { buffer: Buffer; mimetype?: string } | undefined,
): Promise<InlinePart | null> {
  if (uploaded) {
    return {
      data: uploaded.buffer,
      mime: uploaded.mimetype || "image/png",
    };
  }
  if (!env.hatReferenceUrl) return null;
  const response = await fetch(env.hatReferenceUrl, { cache: "no-store" });
  if (!response.ok) return null;
  const buffer = Buffer.from(await response.arrayBuffer());
  const mime = response.headers.get("content-type") ?? "image/png";
  return { data: buffer, mime };
}

interface GeminiResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        inlineData?: { mimeType?: string; data?: string };
      }>;
    };
  }>;
}

interface GeminiTextResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
}

const FALLBACK_TITLES: Record<string, Record<number, string[]>> = {
  HOLDER: {
    0: ["UNPAID INTERN", "PAPER TRAY ASSISTANT", "COFFEE FETCHER"],
    1: ["JUNIOR PAPER WRANGLER", "STAPLE APPRENTICE", "MEMO COURIER"],
    2: ["DESK GOBLIN", "TONER GREMLIN", "PRINT QUEUE WATCHER"],
    3: ["UNDERLING OF THE WEEK", "ASSOCIATE CHAIR WARMER"],
    4: ["TENURED CHAOS AGENT", "REGIONAL JAMMER"],
    5: ["MASCOT OF MID-FUNCTION"],
  },
  MIXED: {
    0: ["INTERIM PAPER OFFICER", "JUNIOR INK STRATEGIST"],
    1: ["ASSOCIATE PRINT TECHNICIAN", "STAPLE MANAGER"],
    2: ["DEPUTY TONER ANALYST", "PROCESS IMPROVEMENT CLERK"],
    3: ["SENIOR PAPER CONSULTANT", "TEAM LEAD, JAM RESPONSE"],
    4: ["DIRECTOR OF PRINTABLE SYNERGY"],
    5: ["DEPARTMENT FOREMAN"],
  },
  STAKED: {
    0: ["FLOOR LEAD, PRINTABLES"],
    1: ["PRINCIPAL JAM RESOLUTION OFFICER"],
    2: ["HEAD OF TONER STRATEGY"],
    3: ["VP OF PAPER OPERATIONS"],
    4: ["CHIEF PRINTING OFFICER"],
    5: ["SUPREME PRINT EXECUTIVE OF PRINTRN"],
  },
};

export function pickFallbackTitle(deptScore: string, clearance: number): string {
  const pool = FALLBACK_TITLES[deptScore] ?? FALLBACK_TITLES.HOLDER;
  const bucket = pool[Math.max(0, Math.min(5, clearance))] ?? pool[0];
  return bucket[Math.floor(Math.random() * bucket.length)] ?? "OFFICE INTERN";
}

export async function generateBadgeTitle(input: {
  departmentScore: string;
  clearanceLevel: number;
  burnStatus?: string;
  burnStatusLevel?: number;
  walletShortHash?: string;
}): Promise<string> {
  const burnStatus = input.burnStatus ?? "UNBURNED PROBATION";
  const burnLevel = input.burnStatusLevel ?? 0;
  const prompt = [
    "You write office-meme job titles for an NFT badge.",
    "Output ONE title only — ALL CAPS, 2 to 5 words, no quotes, no period, no preamble.",
    "Context: PRINTRN is a Solana memecoin's overworked print intern.",
    "The badge is corporate parody — fake jobs about toner, printers, paper jams, memos, staplers, and (for burners) torched office gear, ashes, smoke.",
    `Department Score: ${input.departmentScore} (HOLDER = barely holding / "Barely Functional", MIXED = holds and stakes / "Kinda productive", STAKED = all-in / "Efficient").`,
    `Clearance Level: ${input.clearanceLevel} of 5 (higher = grander, more authoritative title).`,
    `Burn Status: ${burnStatus} (level ${burnLevel} of 5; 0 = has burned nothing / probation, 5 = legendary burner. Higher burn status = lean into pyromaniac / ash / phoenix / scorched-paper flavor on top of the office vibe).`,
    `Seed: ${input.walletShortHash ?? Math.random().toString(36).slice(2, 8)} (use to vary output).`,
    "Blend all three signals — department score sets attitude, clearance sets rank, burn status sets fire/ash flavor.",
    "Examples of good titles: JUNIOR PAPER WRANGLER, DEPUTY TONER COMMISSIONER, CHIEF JAMMING OFFICER, REGIONAL PRINT EVANGELIST, ASH-DUSTED PRINT PRIEST, SUPREME TONER ARSONIST, EMBER GRADE INTERN.",
    "Bad: explanations, prefixes like 'Title:', surrounding quotes, lowercase.",
    "Title:",
  ].join("\n");

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${env.gemini.textModel}:generateContent?key=${env.gemini.apiKey}`;

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 1.05,
          topP: 0.95,
          maxOutputTokens: 64,
          // gemini-2.5-flash spends tokens on internal "thinking" by default
          // which will starve a tight output budget. Disable for fast titles.
          thinkingConfig: { thinkingBudget: 0 },
        },
      }),
    });
    if (!res.ok) {
      return pickFallbackTitle(input.departmentScore, input.clearanceLevel);
    }
    const payload = (await res.json()) as GeminiTextResponse;
    const raw = payload.candidates
      ?.flatMap((c) => c.content?.parts ?? [])
      .map((p) => p.text ?? "")
      .join("")
      .trim();
    const cleaned = cleanTitle(raw ?? "");
    if (cleaned) return cleaned;
  } catch {
    /* fall through to fallback */
  }
  return pickFallbackTitle(input.departmentScore, input.clearanceLevel);
}

function cleanTitle(raw: string): string {
  const firstLine = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (!firstLine) return "";
  const stripped = firstLine
    .replace(/^title\s*[:\-]\s*/i, "")
    .replace(/^["'`“”‘’]+|["'`“”‘’]+$/g, "")
    .replace(/[.!?]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!stripped) return "";
  // 2-5 word guard
  const words = stripped.split(/\s+/);
  const clipped = (words.length > 5 ? words.slice(0, 5) : words).join(" ");
  return clipped.toUpperCase().slice(0, 48);
}

/** Plain-text Gemini output (e.g. JSON curation). */
export async function geminiGenerateText(input: {
  prompt: string;
  maxOutputTokens: number;
  temperature?: number;
}): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${env.gemini.textModel}:generateContent?key=${env.gemini.apiKey}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: input.prompt }] }],
      generationConfig: {
        temperature: input.temperature ?? 0.2,
        topP: 0.9,
        maxOutputTokens: Math.max(256, Math.min(8192, Math.floor(input.maxOutputTokens))),
        thinkingConfig: { thinkingBudget: 0 },
      },
    }),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Gemini ${res.status}: ${text.slice(0, 600) || res.statusText}`);
  }
  const payload = JSON.parse(text) as GeminiTextResponse;
  const out = payload.candidates
    ?.flatMap((c) => c.content?.parts ?? [])
    .map((p) => p.text ?? "")
    .join("")
    .trim();
  if (!out) {
    throw new Error("Gemini returned empty text");
  }
  return out;
}
