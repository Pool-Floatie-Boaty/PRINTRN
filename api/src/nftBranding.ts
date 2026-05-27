import { env } from "./env.js";

/** Bubblegum / Metaplex on-chain metadata name max length. */
const NAME_MAX = 32;

/** Display name for badge JSON + on-chain leaf (same string, truncated). */
export function badgeDisplayName(editionLabel: string): string {
  const raw = `${env.nft.badgeNamePrefix}${editionLabel}`;
  return raw.slice(0, NAME_MAX);
}

/** Pull `#123` style edition from on-chain / JSON metadata `name` (truncated names still keep `#` + digits). */
export function parseBadgeEditionFromMetadataName(
  name: string | null | undefined,
): number | null {
  if (!name) return null;
  const m = String(name).match(/#(\d+)/);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n < 1 || n > 1_000_000_000) return null;
  return Math.floor(n);
}

export function badgeDescriptionMint(): string {
  return env.nft.badgeDescriptionMint;
}

export function badgeDescriptionResync(): string {
  return env.nft.badgeDescriptionResync;
}
