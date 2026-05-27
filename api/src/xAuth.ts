import crypto from "node:crypto";
import { env } from "./env.js";

export const xAuthSessionCookieName = "printrn_x_session";
const xAuthStateCookieName = "printrn_x_oauth";

const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const STATE_TTL_SECONDS = 10 * 60;

type SignedState = {
  state: string;
  verifier: string;
  exp: number;
};

export type XAuthSession = {
  id: string;
  username: string;
  name: string;
  profileImageUrl?: string;
  verified?: boolean;
  verifiedType?: string;
  exp: number;
};

type XTokenResponse = {
  access_token?: string;
  token_type?: string;
  expires_in?: number;
  scope?: string;
  refresh_token?: string;
};

type XMeResponse = {
  data?: {
    id?: string;
    username?: string;
    name?: string;
    profile_image_url?: string;
    verified?: boolean;
    verified_type?: string;
  };
  errors?: { message?: string }[];
};

export function xAuthConfigured(): boolean {
  return (
    env.xAuth.clientId.length > 0 &&
    env.xAuth.redirectUri.length > 0 &&
    env.xAuth.sessionSecret.length > 0
  );
}

export function createXAuthStart(): { url: string; cookie: string } {
  if (!xAuthConfigured()) {
    throw new Error("X OAuth is not configured");
  }

  const state = randomToken(32);
  const verifier = randomToken(64);
  const challenge = base64url(
    crypto.createHash("sha256").update(verifier).digest(),
  );

  const params = new URLSearchParams({
    response_type: "code",
    client_id: env.xAuth.clientId,
    redirect_uri: env.xAuth.redirectUri,
    scope: env.xAuth.scopes.join(" "),
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });

  return {
    url: `https://x.com/i/oauth2/authorize?${params.toString()}`,
    cookie: createCookie(
      xAuthStateCookieName,
      signJson({ state, verifier, exp: Date.now() + STATE_TTL_SECONDS * 1000 }),
      STATE_TTL_SECONDS,
    ),
  };
}

export async function completeXAuthCallback(params: {
  code: string;
  state: string;
  stateCookie: string | null;
}): Promise<{ session: XAuthSession; cookie: string }> {
  const state = params.stateCookie ? verifyJson<SignedState>(params.stateCookie) : null;
  if (!state || Date.now() > state.exp || state.state !== params.state) {
    throw new Error("Invalid or expired X OAuth state");
  }

  const token = await exchangeCodeForToken(params.code, state.verifier);
  if (!token.access_token) {
    throw new Error("X OAuth token response did not include an access token");
  }

  const me = await fetchXMe(token.access_token);
  const exp = Date.now() + SESSION_TTL_SECONDS * 1000;
  const session: XAuthSession = {
    id: me.id,
    username: normalizeUsername(me.username),
    name: me.name || `@${normalizeUsername(me.username)}`,
    profileImageUrl: me.profile_image_url,
    verified: me.verified,
    verifiedType: me.verified_type,
    exp,
  };

  return {
    session,
    cookie: createCookie(
      xAuthSessionCookieName,
      signJson(session),
      SESSION_TTL_SECONDS,
    ),
  };
}

export function clearXAuthCookies(): string[] {
  return [
    clearCookie(xAuthSessionCookieName),
    clearCookie(xAuthStateCookieName),
  ];
}

export function parseXAuthSessionCookie(raw: string | null): XAuthSession | null {
  if (!raw) return null;
  const session = verifyJson<XAuthSession>(raw);
  if (!session || Date.now() > session.exp) return null;
  if (!/^\d+$/.test(session.id)) return null;
  if (!session.username) return null;
  return {
    id: session.id,
    username: normalizeUsername(session.username),
    name: typeof session.name === "string" ? session.name : `@${session.username}`,
    profileImageUrl:
      typeof session.profileImageUrl === "string" ? session.profileImageUrl : undefined,
    verified: session.verified === true,
    verifiedType:
      typeof session.verifiedType === "string" ? session.verifiedType : undefined,
    exp: session.exp,
  };
}

export function xAuthPublicSession(session: XAuthSession): {
  id: string;
  username: string;
  handle: string;
  name: string;
  profileImageUrl?: string;
  verified: boolean;
  verifiedType?: string;
} {
  return {
    id: session.id,
    username: session.username,
    handle: `@${session.username}`,
    name: session.name,
    profileImageUrl: session.profileImageUrl,
    verified: session.verified === true,
    verifiedType: session.verifiedType,
  };
}

export function parseCookieValue(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key !== name) continue;
    return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return null;
}

function secret(): string {
  return env.xAuth.sessionSecret;
}

function signJson(value: unknown): string {
  const payload = base64url(Buffer.from(JSON.stringify(value), "utf8"));
  const sig = crypto.createHmac("sha256", secret()).update(payload).digest();
  return `${payload}.${base64url(sig)}`;
}

function verifyJson<T>(token: string): T | null {
  if (!secret()) return null;
  const dot = token.indexOf(".");
  if (dot < 1) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = crypto.createHmac("sha256", secret()).update(payload).digest();
  let got: Buffer;
  try {
    got = Buffer.from(sig, "base64url");
  } catch {
    return null;
  }
  if (got.length !== expected.length || !crypto.timingSafeEqual(got, expected)) {
    return null;
  }
  try {
    return JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}

async function exchangeCodeForToken(
  code: string,
  verifier: string,
): Promise<XTokenResponse> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: env.xAuth.redirectUri,
    client_id: env.xAuth.clientId,
    code_verifier: verifier,
  });

  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
    "User-Agent": "printrn-api/x-auth",
  };

  if (env.xAuth.clientSecret) {
    headers.Authorization = `Basic ${Buffer.from(
      `${encodeURIComponent(env.xAuth.clientId)}:${encodeURIComponent(env.xAuth.clientSecret)}`,
      "utf8",
    ).toString("base64")}`;
  }

  const res = await fetch("https://api.x.com/2/oauth2/token", {
    method: "POST",
    headers,
    body,
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`X token exchange failed (${res.status}): ${text.slice(0, 240)}`);
  }
  return JSON.parse(text) as XTokenResponse;
}

async function fetchXMe(accessToken: string): Promise<Required<NonNullable<XMeResponse["data"]>>> {
  const params = new URLSearchParams({
    "user.fields": "profile_image_url,verified,verified_type",
  });
  const res = await fetch(`https://api.x.com/2/users/me?${params.toString()}`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "User-Agent": "printrn-api/x-auth",
    },
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`X user lookup failed (${res.status}): ${text.slice(0, 240)}`);
  }
  const json = JSON.parse(text) as XMeResponse;
  const data = json.data;
  if (!data?.id || !data.username) {
    throw new Error("X user lookup response did not include id and username");
  }
  return {
    id: data.id,
    username: data.username,
    name: data.name ?? data.username,
    profile_image_url: data.profile_image_url ?? "",
    verified: data.verified ?? false,
    verified_type: data.verified_type ?? "",
  };
}

function normalizeUsername(value: string | undefined): string {
  return String(value ?? "")
    .replace(/^@+/, "")
    .replace(/[^a-zA-Z0-9_]/g, "")
    .slice(0, 15);
}

function randomToken(bytes: number): string {
  return base64url(crypto.randomBytes(bytes));
}

function base64url(buf: Buffer): string {
  return buf.toString("base64url");
}

function createCookie(name: string, value: string, maxAgeSeconds: number): string {
  const secure = env.publicBaseUrl.startsWith("https://");
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

function clearCookie(name: string): string {
  const secure = env.publicBaseUrl.startsWith("https://");
  const parts = [
    `${name}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}
