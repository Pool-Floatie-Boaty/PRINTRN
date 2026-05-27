import type { RawData, WebSocket, WebSocketServer } from "ws";
import type { IncomingMessage } from "node:http";
import type { Server } from "node:http";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { verifySignature } from "./auth.js";
import { buildBadgeTraits } from "./badge.js";
import { totalBurnedByWalletUi } from "./burns.js";
import {
  clearVaultChatMessages,
  getRuntimeConfigValue,
  insertVaultChatMessage,
  listVaultChatMessages,
  pruneVaultChatMessages,
  setRuntimeConfigValue,
  type VaultChatMessageRow,
} from "./db.js";
import { getHoldings, getPrintrnSupplyUi } from "./solana.js";
import { isAdminDashboardWallet } from "./adminDashboardSession.js";
import { env } from "./env.js";
import { PublicKey } from "@solana/web3.js";

const requireCjs = createRequire(import.meta.url);
/** `require("ws")` is the `WebSocket` class; `WebSocketServer` is attached (see ws/index.js). */
const wsCjs = requireCjs("ws") as import("ws").WebSocket &
  Record<string, unknown>;
const WssCtor = (wsCjs.WebSocketServer ?? wsCjs.Server) as new (opts: {
  noServer?: boolean;
}) => WebSocketServer;

/** Browser + nginx should use this path (WebSocket upgrade). */
export const VAULT_CHAT_PATH = "/api/vault/ws";

const CHAT_MIN_MS = 1400;
const MAX_TEXT = 480;
const MAX_CLEARANCE = 5;
const HISTORY_LIMIT = 240;
const DEFAULT_TTL_SECONDS = 24 * 60 * 60;
const MIN_TTL_SECONDS = 1;
const MAX_TTL_SECONDS = 30 * 24 * 60 * 60;
const TTL_KEY = "vault_chat_ttl_seconds";
const LEGACY_TTL_MINUTES_KEY = "vault_chat_ttl_minutes";
const REVEAL_ALL_KEY = "vault_chat_reveal_all";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

type PublicChatMsg = {
  id: string;
  ts: number;
  tier: number;
  from: string;
  admin: boolean;
  text: string;
};

type ChatSettings = {
  ttlSeconds: number;
  /** Backward compatibility for older loaded clients. */
  ttlMinutes: number;
  revealAll: boolean;
};

type ClientMeta = {
  joined: boolean;
  clearance: number;
  wallet: string;
  handle: string;
  isAdmin: boolean;
  lastChatMs: number;
};

function settings(): ChatSettings {
  const rawSeconds = getRuntimeConfigValue(TTL_KEY);
  const legacyMinutes = getRuntimeConfigValue(LEGACY_TTL_MINUTES_KEY);
  const rawTtl =
    rawSeconds != null
      ? Number(rawSeconds)
      : legacyMinutes != null
        ? Number(legacyMinutes) * 60
        : DEFAULT_TTL_SECONDS;
  const ttlSeconds = clampTtlSeconds(rawTtl);
  const revealAll = String(getRuntimeConfigValue(REVEAL_ALL_KEY) ?? "false") === "true";
  return { ttlSeconds, ttlMinutes: Math.ceil(ttlSeconds / 60), revealAll };
}

function clampTtlSeconds(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_TTL_SECONDS;
  return Math.max(MIN_TTL_SECONDS, Math.min(MAX_TTL_SECONDS, Math.floor(value)));
}

function ttlMs(s: ChatSettings): number {
  return s.ttlSeconds * 1000;
}

function chatSessionSecret(): string {
  return env.adminDashboard.sessionSecret || env.adminToken;
}

function b64url(buf: Buffer): string {
  return buf.toString("base64url");
}

function createChatSession(wallet: string): { token: string; expiresAt: number } | null {
  const secret = chatSessionSecret();
  if (!secret) return null;
  const expiresAt = Date.now() + SESSION_TTL_MS;
  const payload = b64url(Buffer.from(JSON.stringify({ w: wallet, exp: expiresAt }), "utf8"));
  const sig = crypto.createHmac("sha256", secret).update(payload).digest();
  return { token: `${payload}.${b64url(sig)}`, expiresAt };
}

function verifyChatSession(token: string): { wallet: string } | null {
  const secret = chatSessionSecret();
  if (!secret) return null;
  const dot = token.indexOf(".");
  if (dot < 1) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = crypto.createHmac("sha256", secret).update(payload).digest();
  let got: Buffer;
  let data: { w?: string; exp?: number };
  try {
    got = Buffer.from(sig, "base64url");
    data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      w?: string;
      exp?: number;
    };
  } catch {
    return null;
  }
  if (got.length !== expected.length || !crypto.timingSafeEqual(got, expected)) {
    return null;
  }
  if (typeof data.w !== "string" || typeof data.exp !== "number") return null;
  if (Date.now() > data.exp) return null;
  return { wallet: data.w };
}

function toPublicMsg(row: VaultChatMessageRow): PublicChatMsg {
  return {
    id: row.id,
    ts: row.created_at,
    tier: row.tier,
    from: row.display_name,
    admin: isAdminDashboardWallet(row.wallet),
    text: row.text,
  };
}

function historyForClient(clearance: number, s = settings()): PublicChatMsg[] {
  pruneVaultChatMessages(ttlMs(s));
  return listVaultChatMessages({
    retainMs: ttlMs(s),
    clearance,
    revealAll: s.revealAll,
    limit: HISTORY_LIMIT,
  }).map(toPublicMsg);
}

function sanitizeText(s: string): string {
  return s.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
}

async function clearanceForWallet(
  wallet: string,
  opts?: { allowAdminOverride?: boolean },
): Promise<{
  clearance: number;
  fired: boolean;
  isAdmin: boolean;
}> {
  if (opts?.allowAdminOverride !== false && isAdminDashboardWallet(wallet)) {
    return { clearance: MAX_CLEARANCE, fired: false, isAdmin: true };
  }
  const [holdings, supplyUi, burnedUi] = await Promise.all([
    getHoldings(wallet),
    getPrintrnSupplyUi(),
    totalBurnedByWalletUi(wallet),
  ]);
  const traits = buildBadgeTraits({ wallet, holdings, supplyUi, burnedUi });
  const c = Math.max(
    0,
    Math.min(MAX_CLEARANCE, Math.floor(Number(traits.clearanceLevel) || 0)),
  );
  return { clearance: c, fired: Boolean(traits.fired), isAdmin: false };
}

function parseJoinAuth(
  raw: unknown,
): { wallet: string; nonce: string; expiresAt: number; signature: string } | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const wallet = o.wallet;
  const nonce = o.nonce;
  const expiresAt = o.expiresAt;
  const signature = o.signature;
  if (
    typeof wallet !== "string" ||
    typeof nonce !== "string" ||
    typeof expiresAt !== "number" ||
    typeof signature !== "string"
  ) {
    return null;
  }
  return { wallet, nonce, expiresAt, signature };
}

let upgradeAttached = false;

export function attachVaultChat(httpServer: Server): WebSocketServer {
  if (upgradeAttached) {
    throw new Error("[vault-chat] attachVaultChat called twice");
  }
  upgradeAttached = true;

  const wss = new WssCtor({ noServer: true });

  httpServer.on("upgrade", (req: IncomingMessage, socket, head) => {
    try {
      const host = req.headers.host || "127.0.0.1";
      const url = new URL(req.url || "/", `http://${host}`);
      if (url.pathname !== VAULT_CHAT_PATH) return;
      wss.handleUpgrade(req, socket, head, (ws) => {
        const meta: ClientMeta = {
          joined: false,
          clearance: 0,
          wallet: "",
          handle: "",
          isAdmin: false,
          lastChatMs: 0,
        };
        (ws as WebSocket & { __vc: ClientMeta }).__vc = meta;

        ws.on("message", (buf) => {
          void handleClientMessage(wss, ws, meta, buf);
        });
      });
    } catch {
      socket.destroy();
    }
  });

  return wss;
}

async function handleClientMessage(
  wss: WebSocketServer,
  ws: WebSocket,
  meta: ClientMeta,
  buf: RawData,
): Promise<void> {
  let payload: unknown;
  try {
    payload = JSON.parse(buf.toString("utf8"));
  } catch {
    safeSend(ws, { type: "error", message: "invalid json" });
    return;
  }
  if (!payload || typeof payload !== "object") return;
  const p = payload as Record<string, unknown>;
  const type = p.type;

  if (type === "join") {
    let wallet = "";
    let chatSession: { token: string; expiresAt: number } | null = null;
    if (typeof p.session === "string") {
      wallet = verifyChatSession(p.session)?.wallet ?? "";
    }
    if (!wallet) {
      const auth = parseJoinAuth(p.auth);
      if (!auth) {
        safeSend(ws, { type: "error", message: "join requires auth" });
        return;
      }
      if (
        !verifySignature({
          wallet: auth.wallet,
          nonce: auth.nonce,
          expiresAt: auth.expiresAt,
          signatureBase58: auth.signature,
        })
      ) {
        safeSend(ws, { type: "error", message: "invalid wallet signature" });
        return;
      }
      wallet = auth.wallet;
      chatSession = createChatSession(wallet);
    }
    const { clearance, fired, isAdmin } = await clearanceForWallet(wallet);
    if (fired || clearance < 1) {
      safeSend(ws, {
        type: "error",
        message: "vault chat requires clearance 1+ and not fired",
      });
      return;
    }
    const short = wallet.slice(0, 8);
    meta.joined = true;
    meta.clearance = clearance;
    meta.wallet = wallet;
    meta.handle = short;
    meta.isAdmin = isAdmin;
    meta.lastChatMs = 0;
    const s = settings();
    safeSend(ws, {
      type: "joined",
      clearance,
      isAdmin,
      handle: meta.handle,
      settings: s,
      session: chatSession,
      history: historyForClient(clearance, s),
    });
    return;
  }

  if (type === "joinPublic") {
    const rawWallet = typeof p.wallet === "string" ? p.wallet.trim() : "";
    let wallet = "";
    try {
      wallet = new PublicKey(rawWallet).toBase58();
    } catch {
      safeSend(ws, { type: "error", message: "invalid wallet" });
      return;
    }
    if (isAdminDashboardWallet(wallet)) {
      safeSend(ws, {
        type: "error",
        message: "admin wallet requires signed auth",
      });
      return;
    }
    const { clearance, fired } = await clearanceForWallet(wallet, {
      allowAdminOverride: false,
    });
    if (fired || clearance < 1) {
      safeSend(ws, {
        type: "error",
        message: "vault chat requires clearance 1+ and not fired",
      });
      return;
    }
    meta.joined = true;
    meta.clearance = clearance;
    meta.wallet = wallet;
    meta.handle = wallet.slice(0, 8);
    meta.isAdmin = false;
    meta.lastChatMs = 0;
    const s = settings();
    safeSend(ws, {
      type: "joined",
      clearance,
      isAdmin: false,
      handle: meta.handle,
      settings: s,
      session: null,
      history: historyForClient(clearance, s),
    });
    return;
  }

  if (type === "settings") {
    if (!meta.joined || !meta.isAdmin) {
      safeSend(ws, { type: "error", message: "admin wallet required" });
      return;
    }
    if (p.ttlSeconds !== undefined || p.ttlMinutes !== undefined) {
      const raw =
        p.ttlSeconds !== undefined
          ? Number(p.ttlSeconds)
          : Number(p.ttlMinutes) * 60;
      setRuntimeConfigValue(TTL_KEY, String(clampTtlSeconds(raw)));
    }
    if (p.revealAll !== undefined) {
      setRuntimeConfigValue(REVEAL_ALL_KEY, p.revealAll === true ? "true" : "false");
    }
    const s = settings();
    pruneVaultChatMessages(ttlMs(s));
    broadcastSettingsAndHistory(wss, s);
    return;
  }

  if (type === "clear") {
    if (!meta.joined || !meta.isAdmin) {
      safeSend(ws, { type: "error", message: "admin wallet required" });
      return;
    }
    const cleared = clearVaultChatMessages();
    broadcastSettingsAndHistory(wss, settings(), {
      message: `Chat cleared (${cleared} messages removed)`,
    });
    return;
  }

  if (type === "chat") {
    if (!meta.joined) {
      safeSend(ws, { type: "error", message: "join first" });
      return;
    }
    const now = Date.now();
    if (now - meta.lastChatMs < CHAT_MIN_MS) {
      safeSend(ws, { type: "error", message: "slow down" });
      return;
    }
    const text = sanitizeText(typeof p.text === "string" ? p.text : "");
    if (!text) {
      safeSend(ws, { type: "error", message: "empty message" });
      return;
    }
    const s = settings();
    pruneVaultChatMessages(ttlMs(s));
    const tier = Math.max(1, Math.min(MAX_CLEARANCE, meta.clearance));
    const row = insertVaultChatMessage({
      wallet: meta.wallet,
      displayName: meta.handle,
      tier,
      text,
      createdAt: now,
    });
    meta.lastChatMs = now;
    broadcastVisible(wss, toPublicMsg(row), s);
    return;
  }

  if (type === "ping") {
    safeSend(ws, { type: "pong", ts: Date.now() });
  }
}

function safeSend(ws: WebSocket, obj: unknown): void {
  if (ws.readyState !== wsCjs.OPEN) return;
  try {
    ws.send(JSON.stringify(obj));
  } catch {
    /* ignore */
  }
}

function broadcastVisible(
  wss: WebSocketServer,
  msg: PublicChatMsg,
  s = settings(),
): void {
  const packet = JSON.stringify({ type: "chat", msg });
  for (const client of wss.clients) {
    const m = (client as WebSocket & { __vc?: ClientMeta }).__vc;
    if (!m?.joined || client.readyState !== wsCjs.OPEN) continue;
    if (s.revealAll || m.clearance >= msg.tier) {
      try {
        client.send(packet);
      } catch {
        /* ignore */
      }
    }
  }
}

function broadcastSettingsAndHistory(
  wss: WebSocketServer,
  s = settings(),
  extra?: { message: string },
): void {
  for (const client of wss.clients) {
    const m = (client as WebSocket & { __vc?: ClientMeta }).__vc;
    if (!m?.joined || client.readyState !== wsCjs.OPEN) continue;
    safeSend(client, {
      type: "settings",
      settings: s,
      history: historyForClient(m.clearance, s),
      systemMessage: extra?.message,
    });
  }
}
