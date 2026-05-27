import sharp from "sharp";
import type { HoldingsBreakdown } from "./solana.js";

/** Human-facing copy for badge + metadata; internal codes stay HOLDER / MIXED / STAKED. */
export function formatDepartmentScoreLabel(
  score: string | null | undefined,
): string {
  const s = String(score ?? "")
    .trim()
    .toUpperCase();
  switch (s) {
    case "HOLDER":
      return "Barely Functional";
    case "MIXED":
      return "Kinda productive";
    case "STAKED":
      return "Efficient";
    case "FIRED":
      return "FIRED";
    case "UNVERIFIED":
      return "Unverified";
    default:
      return score && String(score).trim() ? String(score).trim() : "Unverified";
  }
}

export interface BadgeTraits {
  employeeName: string;
  departmentScore:
    | "HOLDER"
    | "MIXED"
    | "STAKED"
    | "FIRED"
    | "UNVERIFIED";
  clearanceLevel: number;
  clearancePercent: number;
  burnStatus: string;
  burnStatusLevel: number;
  burnStatusPercent: number;
  burnStatusColor: string;
  totalPrintrn: number;
  walletPrintrn: number;
  stakedPrintrn: number;
  title: string;
  fired: boolean;
  /**
   * Global collection edition (1-based): this badge's index in the total
   * mint run across all wallets — not a per-wallet counter.
   */
  mintNumber?: number;
  /** How many badges are minted in this collection so far (same watermark as stats / tree). */
  collectionMintedTotal?: number;
  /** Next global edition # if this wallet mints now (`collectionMintedTotal + 1`). */
  nextMintNumber?: number;
}

export function buildBadgeTraits(input: {
  wallet: string;
  employeeName?: string;
  holdings: HoldingsBreakdown;
  supplyUi: number;
  burnedUi?: number;
  title?: string;
}): BadgeTraits {
  const employeeName = cleanEmployeeName(input.employeeName) || input.wallet;
  const wallet = input.holdings.walletPrintrn;
  const staked = input.holdings.stakedPrintrn;
  const total = input.holdings.totalPrintrn;
  const stakedRatio = total > 0 ? staked / total : 0;
  const fired = total <= 0;

  let departmentScore: BadgeTraits["departmentScore"] = "HOLDER";
  if (fired) {
    departmentScore = "FIRED";
  } else if (staked > 0 && stakedRatio >= 0.999) {
    departmentScore = "STAKED";
  } else if (staked > 0) {
    departmentScore = "MIXED";
  }

  const percent = input.supplyUi > 0 ? (total / input.supplyUi) * 100 : 0;
  let clearanceLevel = 0;
  if (fired) clearanceLevel = 0;
  else if (percent >= 1) clearanceLevel = 5;
  else if (percent >= 0.5) clearanceLevel = 4;
  else if (percent >= 0.25) clearanceLevel = 3;
  else if (percent >= 0.1) clearanceLevel = 2;
  else if (percent >= 0.05) clearanceLevel = 1;

  const burnedPercent =
    input.supplyUi > 0 ? ((input.burnedUi ?? 0) / input.supplyUi) * 100 : 0;
  const burnStatus = burnStatusForPercent(burnedPercent);

  return {
    employeeName,
    departmentScore,
    clearanceLevel,
    clearancePercent: percent,
    burnStatus: burnStatus.name,
    burnStatusLevel: burnStatus.level,
    burnStatusPercent: burnedPercent,
    burnStatusColor: burnStatus.color,
    totalPrintrn: total,
    walletPrintrn: wallet,
    stakedPrintrn: staked,
    title: fired ? "TERMINATED" : (input.title ?? "OFFICE INTERN").toUpperCase(),
    fired,
  };
}

export function burnStatusForPercent(percent: number): {
  name: string;
  level: number;
  color: string;
} {
  if (percent >= 1) {
    return { name: "PAPERCLIP PHOENIX", level: 5, color: "#f97316" };
  }
  if (percent >= 0.5) {
    return { name: "INFERNO EXECUTIVE", level: 4, color: "#ef4444" };
  }
  if (percent >= 0.25) {
    return { name: "BONFIRE MANAGER", level: 3, color: "#f59e0b" };
  }
  if (percent >= 0.1) {
    return { name: "TONER TORCHBEARER", level: 2, color: "#eab308" };
  }
  if (percent >= 0.05) {
    return { name: "SPARK CLERK", level: 1, color: "#38bdf8" };
  }
  return { name: "UNBURNED PROBATION", level: 0, color: "#64748b" };
}

export function buildPlaceholderTraits(input?: {
  walletShort?: string;
}): BadgeTraits {
  return {
    employeeName: input?.walletShort ?? "— CONNECT WALLET —",
    departmentScore: "UNVERIFIED",
    clearanceLevel: 0,
    clearancePercent: 0,
    burnStatus: "UNVERIFIED",
    burnStatusLevel: 0,
    burnStatusPercent: 0,
    burnStatusColor: "#64748b",
    totalPrintrn: 0,
    walletPrintrn: 0,
    stakedPrintrn: 0,
    title: "PENDING",
    fired: false,
  };
}

export async function renderBadgePng(input: {
  pfpImage?: Buffer | null;
  pfpMime?: string;
  mintId: string;
  /** When set, COLLECTION # on the badge is this global edition (not UUID-derived). */
  mintNumber?: number;
  traits: BadgeTraits;
}): Promise<Buffer> {
  const pfpSvg =
    input.pfpImage && input.pfpImage.length > 0
      ? `<image href="data:${input.pfpMime || "image/png"};base64,${input.pfpImage.toString("base64")}" x="18" y="132" width="170" height="170" preserveAspectRatio="xMidYMid slice" clip-path="url(#pfpClip)"/>`
      : `
        <rect x="18" y="132" width="170" height="170" fill="#1f2937" clip-path="url(#pfpClip)"/>
        <g clip-path="url(#pfpClip)" transform="translate(18,132)">
          <circle cx="85" cy="70" r="34" fill="#374151"/>
          <path d="M30 170 C 30 125, 140 125, 140 170 Z" fill="#374151"/>
          <text x="85" y="160" font-family="Arial Black, Impact, sans-serif" font-size="14" fill="#9ca3af" text-anchor="middle" letter-spacing="2">NO PHOTO</text>
        </g>`;
  const pfp = "";
  const tokenId =
    input.mintNumber != null && Number.isFinite(input.mintNumber)
      ? `#${input.mintNumber}`
      : input.mintId.slice(0, 8).toUpperCase();
  const bars = barcodeBars(input.mintId);
  const burnColor = input.traits.burnStatusColor;
  const fired = input.traits.fired;
  const pfpFrameStroke = fired ? "#b91c1c" : "#6b2fcf";
  const pips = [1, 2, 3, 4, 5]
    .map((n) => {
      const fill = n <= input.traits.clearanceLevel ? "#6b2fcf" : "#d9cdf2";
      const stroke = n <= input.traits.clearanceLevel ? "#4a1d99" : "#c8b8ea";
      return `<rect x="${260 + (n - 1) * 42}" y="358" width="34" height="18" rx="2" fill="${fill}" stroke="${stroke}" />`;
    })
    .join("");

  const firedOverlay = fired
    ? `
    <g opacity=".95">
      <line x1="20" y1="134" x2="186" y2="300" stroke="#b91c1c" stroke-width="14" stroke-linecap="round"/>
      <line x1="186" y1="134" x2="20" y2="300" stroke="#b91c1c" stroke-width="14" stroke-linecap="round"/>
      <line x1="20" y1="134" x2="186" y2="300" stroke="#fee2e2" stroke-width="4" stroke-linecap="round"/>
      <line x1="186" y1="134" x2="20" y2="300" stroke="#fee2e2" stroke-width="4" stroke-linecap="round"/>
    </g>
    <g transform="rotate(-14 270 240)">
      <rect x="170" y="222" width="200" height="44" rx="3" fill="#fee2e2" stroke="#b91c1c" stroke-width="3"/>
      <text x="270" y="253" font-family="Arial Black, Archivo Black, Impact, sans-serif" font-size="26" fill="#b91c1c" text-anchor="middle" letter-spacing="2">FIRED</text>
    </g>`
    : "";

  const clearanceBlock = fired
    ? `
    <text x="206" y="344" font-family="Arial Black, Archivo Black, Impact, sans-serif" font-size="11" letter-spacing=".6" fill="#b91c1c">CLEARANCE</text>
    <rect x="206" y="350" width="244" height="34" rx="2" fill="#b91c1c" stroke="#7f1d1d" stroke-width="2"/>
    <text x="216" y="374" font-family="Arial Black, Archivo Black, Impact, sans-serif" font-size="20" fill="#fee2e2" letter-spacing="3">FIRED</text>
    <text x="206" y="394" font-family="JetBrains Mono, Consolas, monospace" font-size="9" fill="#7f1d1d">ACCESS REVOKED — NO PRINTRN</text>`
    : `
    <text x="206" y="344" font-family="Arial Black, Archivo Black, Impact, sans-serif" font-size="11" letter-spacing=".6" fill="#6b2fcf">CLEARANCE LEVEL</text>
    ${pips}
    <text x="206" y="392" font-family="JetBrains Mono, Consolas, monospace" font-size="9" fill="#4a1d99">${input.traits.clearancePercent.toFixed(3)}% OF SUPPLY</text>`;

  const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="1560" height="2340" viewBox="0 0 520 780">
  <defs>
    <clipPath id="pfpClip"><rect x="18" y="132" width="170" height="170" rx="4"/></clipPath>
    <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="8" stdDeviation="12" flood-color="#000" flood-opacity=".35"/>
    </filter>
    <linearGradient id="sleeve" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#ffffff" stop-opacity=".18"/>
      <stop offset=".35" stop-color="#ffffff" stop-opacity=".07"/>
      <stop offset="1" stop-color="#ffffff" stop-opacity=".02"/>
    </linearGradient>
  </defs>

  <rect width="520" height="780" fill="#0a0a0a"/>
  <rect x="18" y="20" width="484" height="724" rx="14" fill="url(#sleeve)" stroke="#ffffff" stroke-opacity=".38" stroke-width="1.5"/>
  <rect x="220" y="34" width="80" height="14" rx="7" fill="#000" fill-opacity=".15" stroke="#fff" stroke-opacity=".5"/>
  ${[34, 108, 182, 256, 330, 404, 478].map((x) => `<circle cx="${x}" cy="42" r="4.5" fill="#000" fill-opacity=".4"/>`).join("")}

  <g filter="url(#shadow)">
    <rect x="36" y="72" width="448" height="620" rx="4" fill="#f1ead6"/>
    <rect x="36" y="72" width="448" height="94" fill="#0a0a0a"/>
    <text x="54" y="121" font-family="Arial Black, Archivo Black, Impact, sans-serif" font-size="38" letter-spacing="-2" fill="#fff">printrn</text>
    <rect x="54" y="130" width="74" height="4" fill="#6b2fcf"/>
    <circle cx="424" cy="111" r="11" fill="none" stroke="#fff" stroke-width="1.5"/>
    <ellipse cx="424" cy="111" rx="4.5" ry="11" fill="none" stroke="#fff" stroke-width="1.2"/>
    <ellipse cx="424" cy="111" rx="11" ry="4.5" fill="none" stroke="#fff" stroke-width="1.2"/>
    ${bars}

    ${pfpSvg}${pfp}
    <rect x="18" y="132" width="170" height="170" rx="4" fill="none" stroke="${pfpFrameStroke}" stroke-width="${fired ? 4 : 2}"/>
    ${firedOverlay}

    ${field("EMPLOYEE", fit(input.traits.employeeName, 22), 206, 146, 26)}
    ${field("COLLECTION #", tokenId, 206, 218, 18)}
    ${field(
      "DEPARTMENT SCORE",
      formatDepartmentScoreLabel(input.traits.departmentScore).toUpperCase(),
      206,
      290,
      18,
    )}
    ${clearanceBlock}

    <rect x="36" y="428" width="448" height="96" fill="#e6dfc7"/>
    <text x="60" y="466" font-family="Arial Black, Archivo Black, Impact, sans-serif" font-size="13" fill="#0a0a0a">CLOCK IN.</text>
    <text x="60" y="484" font-family="Arial Black, Archivo Black, Impact, sans-serif" font-size="13" fill="#0a0a0a">PRINT.</text>
    <text x="60" y="502" font-family="Arial Black, Archivo Black, Impact, sans-serif" font-size="13" fill="#0a0a0a">WIN.</text>
    <text x="206" y="462" font-family="Arial Black, Archivo Black, Impact, sans-serif" font-size="11" letter-spacing=".6" fill="#6b2fcf">STATUS</text>
    <rect x="206" y="474" width="244" height="34" rx="2" fill="${burnColor}" stroke="#0a0a0a" opacity=".92"/>
    <text x="216" y="497" font-family="Arial Black, Archivo Black, Impact, sans-serif" font-size="13" fill="#0a0a0a">${escapeText(fit(input.traits.burnStatus, 24))}</text>
    <text x="206" y="520" font-family="JetBrains Mono, Consolas, monospace" font-size="8.5" fill="#4a1d99">${input.traits.burnStatusPercent.toFixed(3)}% OF SUPPLY BURNED</text>

    <rect x="36" y="632" width="448" height="60" fill="#0a0a0a"/>
    <rect x="60" y="654" width="22" height="16" rx="2" fill="#fff"/>
    <rect x="66" y="648" width="12" height="8" rx="1" fill="#fff"/>
    <rect x="67" y="666" width="10" height="8" fill="#6b2fcf"/>
    <text x="98" y="656" font-family="Arial Black, Archivo Black, Impact, sans-serif" font-size="12" fill="#fff">${escapeText(fit(input.traits.title, 30))}</text>
    <text x="98" y="672" font-family="JetBrains Mono, Consolas, monospace" font-size="10" fill="#999">OF PRINTRN</text>
    <text x="450" y="662" font-family="Arial Black, Archivo Black, Impact, sans-serif" font-size="10" fill="#fff" text-anchor="end">ALL PAPER. NO SLEEP.</text>
  </g>
</svg>`;

  return sharp(Buffer.from(svg)).png().toBuffer();
}

function cleanEmployeeName(value: string | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim().slice(0, 32);
}

function fit(value: string, max = 22): string {
  return value.length > max ? `${value.slice(0, max - 1)}...` : value;
}

function escapeText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function field(label: string, value: string, x: number, y: number, size: number): string {
  return `
    <text x="${x}" y="${y}" font-family="Arial Black, Archivo Black, Impact, sans-serif" font-size="11" letter-spacing=".6" fill="#6b2fcf">${escapeText(label)}</text>
    <rect x="${x}" y="${y + 10}" width="244" height="${size + 12}" rx="2" fill="#d9cdf2" stroke="#c8b8ea"/>
    <text x="${x + 8}" y="${y + size + 10}" font-family="Arial Black, Archivo Black, Impact, sans-serif" font-size="${size}" fill="#0a0a0a">${escapeText(value)}</text>
  `;
}

function barcodeBars(seedText: string): string {
  let seed = 0;
  for (const ch of seedText) seed = (seed * 31 + ch.charCodeAt(0)) % 233280;
  const parts: string[] = [];
  let x = 54;
  for (let i = 0; i < 70; i++) {
    seed = (seed * 9301 + 49297) % 233280;
    const r = seed / 233280;
    const w = 1 + Math.round(r * 3);
    const h = 6 + Math.round(r * 10);
    parts.push(`<rect x="${x}" y="${150 - h}" width="${w}" height="${h}" fill="#fff"/>`);
    x += w + 1;
  }
  return parts.join("");
}
