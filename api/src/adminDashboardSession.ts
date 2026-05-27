import crypto from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import { env } from "./env.js";

export const adminDashboardCookieName = "printrn_admin_dash";

export function adminDashboardSessionSecretConfigured(): boolean {
  return env.adminDashboard.sessionSecret.length > 0;
}

export function isAdminDashboardConfigured(): boolean {
  return (
    env.adminDashboard.allowlistWallets.size > 0 &&
    adminDashboardSessionSecretConfigured()
  );
}

export function isAdminDashboardWallet(wallet: string): boolean {
  let pub: string;
  try {
    pub = new PublicKey(wallet.trim()).toBase58();
  } catch {
    return false;
  }
  return env.adminDashboard.allowlistWallets.has(pub);
}

export function verifyAdminDashboardPassword(input: unknown): boolean {
  const required = env.adminDashboard.passwordPlain;
  if (!required) return true;
  if (typeof input !== "string") return false;
  const a = Buffer.from(required, "utf8");
  const b = Buffer.from(input, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/** True when ADMIN_DASHBOARD_PASSWORD is set (login UI treats password as required). */
export function adminDashboardPasswordRequired(): boolean {
  return env.adminDashboard.passwordPlain.length > 0;
}

function b64url(buf: Buffer): string {
  return buf.toString("base64url");
}

function fromB64url(s: string): Buffer | null {
  try {
    return Buffer.from(s, "base64url");
  } catch {
    return null;
  }
}

function hmacSecret(): string {
  return env.adminDashboard.sessionSecret;
}

/** Set-Cookie header value (full `Set-Cookie: ...` uses this as the cookie pair + attributes). */
export function createAdminDashboardCookie(wallet: string): string {
  const pub = new PublicKey(wallet.trim()).toBase58();
  const exp = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const payload = Buffer.from(JSON.stringify({ w: pub, exp }), "utf8");
  const pB64 = b64url(payload);
  const sig = crypto.createHmac("sha256", hmacSecret()).update(pB64).digest();
  const token = `${pB64}.${b64url(sig)}`;
  const secure = env.publicBaseUrl.startsWith("https://");
  const parts = [
    `${adminDashboardCookieName}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=604800",
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function clearAdminDashboardCookie(): string {
  const secure = env.publicBaseUrl.startsWith("https://");
  const parts = [
    `${adminDashboardCookieName}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function parseAdminDashboardSession(
  token: string,
): { wallet: string; exp: number } | null {
  if (!hmacSecret()) return null;
  const dot = token.indexOf(".");
  if (dot < 1) return null;
  const pB64 = token.slice(0, dot);
  const sigB64 = token.slice(dot + 1);
  const expected = crypto.createHmac("sha256", hmacSecret()).update(pB64).digest();
  const got = fromB64url(sigB64);
  if (!got || got.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(got, expected)) return null;
  const payload = fromB64url(pB64);
  if (!payload) return null;
  let j: { w?: string; exp?: number };
  try {
    j = JSON.parse(payload.toString("utf8")) as { w?: string; exp?: number };
  } catch {
    return null;
  }
  if (typeof j.w !== "string" || typeof j.exp !== "number") return null;
  return { wallet: j.w, exp: j.exp };
}
