import type { IncomingMessage, Server } from "node:http";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import type { RawData, WebSocket, WebSocketServer } from "ws";
import { PublicKey } from "@solana/web3.js";
import { verifyWalletSignInPayload } from "./auth.js";
import { hasMintedBadgeForWallet } from "./db.js";
import { env } from "./env.js";
import { walletHasOnChainPrintrnBadge } from "./heliusWalletCnfts.js";
import { getPrintrnPriceUsd } from "./price.js";
import { getHoldings } from "./solana.js";

const requireCjs = createRequire(import.meta.url);
const wsCjs = requireCjs("ws") as import("ws").WebSocket &
  Record<string, unknown>;
const WssCtor = (wsCjs.WebSocketServer ?? wsCjs.Server) as new (opts: {
  noServer?: boolean;
}) => WebSocketServer;

export const OFFICE_ROOM_PATH = "/api/office/ws";

const MAX_HANDLE = 15;
const MAX_CHAT_TEXT = 180;
const CHAT_MIN_MS = 650;
const MOVE_MIN_MS = 55;
const HISTORY_LIMIT = 40;

type OfficeClient = {
  id: string;
  joined: boolean;
  handle: string;
  wallet: string;
  displayName: string;
  kind: string;
  color: string;
  x: number;
  y: number;
  lastChatMs: number;
  lastMoveMs: number;
};

type PublicOfficeUser = {
  id: string;
  handle: string;
  wallet: string;
  displayName: string;
  kind: string;
  color: string;
  x: number;
  y: number;
};

type OfficeChat = {
  id: string;
  from: string;
  text: string;
  ts: number;
};

export type OfficeAccess = {
  wallet: string;
  eligible: boolean;
  reason: "badge" | "token" | "none";
  hasBadge: boolean;
  tokenEligible: boolean;
  usdValue: number;
  thresholdUsd: number;
  priceUsd: number;
  walletPrintrn: number;
  stakedPrintrn: number;
  totalPrintrn: number;
};

const chatHistory: OfficeChat[] = [];
let upgradeAttached = false;

const projectLooks: Record<
  string,
  { displayName: string; kind: string; color: string }
> = {
  printrn: { displayName: "PRINTRN", kind: "printrn", color: "#4f46e5" },
  ket: { displayName: "KET", kind: "ket", color: "#22c55e" },
  cheeto: { displayName: "CHEETO", kind: "cheeto", color: "#f97316" },
};

export function attachOfficeRoom(httpServer: Server): WebSocketServer {
  if (upgradeAttached) {
    throw new Error("[office-room] attachOfficeRoom called twice");
  }
  upgradeAttached = true;

  const wss = new WssCtor({ noServer: true });

  httpServer.on("upgrade", (req: IncomingMessage, socket, head) => {
    try {
      const host = req.headers.host || "127.0.0.1";
      const url = new URL(req.url || "/", `http://${host}`);
      if (url.pathname !== OFFICE_ROOM_PATH) return;

      wss.handleUpgrade(req, socket, head, (ws) => {
        const meta: OfficeClient = {
          id: crypto.randomUUID(),
          joined: false,
          handle: "",
          wallet: "",
          displayName: "",
          kind: "intern",
          color: "#4f46e5",
          x: 50,
          y: 74,
          lastChatMs: 0,
          lastMoveMs: 0,
        };
        (ws as WebSocket & { __office?: OfficeClient }).__office = meta;

        ws.on("message", (buf) => {
          handleClientMessage(wss, ws, meta, buf);
        });
        ws.on("close", () => {
          if (meta.joined) {
            broadcast(wss, { type: "left", id: meta.id });
            broadcastRoster(wss);
          }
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
  meta: OfficeClient,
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

  if (p.type === "join") {
    let auth;
    try {
      auth = verifyWalletSignInPayload(p.auth);
    } catch {
      safeSend(ws, { type: "error", message: "wallet signature required" });
      return;
    }

    let access: OfficeAccess;
    try {
      access = await evaluateOfficeAccess(auth.wallet);
    } catch (err) {
      safeSend(ws, {
        type: "error",
        message: err instanceof Error ? err.message : "office gate failed",
      });
      return;
    }
    if (!access.eligible) {
      safeSend(ws, {
        type: "error",
        message: `hold a PRINTRN badge or $${access.thresholdUsd} worth of PRINTRN to enter`,
        access,
      });
      return;
    }

    const wallet = new PublicKey(auth.wallet).toBase58();
    const handle = wallet.slice(0, 8);
    const look = projectLooks[handle.toLowerCase()] ?? {
      displayName: `${wallet.slice(0, 4)}...${wallet.slice(-4)}`,
      kind: "intern",
      color: pickColor(handle),
    };
    const spawn = spawnPoint(handle);

    meta.joined = true;
    meta.handle = handle;
    meta.wallet = wallet;
    meta.displayName = look.displayName;
    meta.kind = look.kind;
    meta.color = look.color;
    meta.x = spawn.x;
    meta.y = spawn.y;
    meta.lastChatMs = 0;
    meta.lastMoveMs = 0;

    safeSend(ws, {
      type: "joined",
      you: toPublicUser(meta),
      access,
      users: listUsers(wss),
      history: chatHistory,
    });
    broadcast(wss, { type: "user", user: toPublicUser(meta) }, ws);
    broadcastRoster(wss);
    return;
  }

  if (!meta.joined) {
    safeSend(ws, { type: "error", message: "join first" });
    return;
  }

  if (p.type === "move") {
    const now = Date.now();
    if (now - meta.lastMoveMs < MOVE_MIN_MS) return;
    meta.lastMoveMs = now;
    meta.x = clampNumber(Number(p.x), 5, 95, meta.x);
    meta.y = clampNumber(Number(p.y), 13, 90, meta.y);
    broadcast(wss, { type: "move", id: meta.id, x: meta.x, y: meta.y });
    return;
  }

  if (p.type === "chat") {
    const now = Date.now();
    if (now - meta.lastChatMs < CHAT_MIN_MS) {
      safeSend(ws, { type: "error", message: "slow down" });
      return;
    }
    const text = sanitizeText(typeof p.text === "string" ? p.text : "");
    if (!text) return;
    meta.lastChatMs = now;
    const msg = { id: crypto.randomUUID(), from: meta.id, text, ts: now };
    chatHistory.push(msg);
    while (chatHistory.length > HISTORY_LIMIT) chatHistory.shift();
    broadcast(wss, { type: "chat", msg });
    return;
  }

  if (p.type === "ping") {
    safeSend(ws, { type: "pong", ts: Date.now() });
  }
}

function listUsers(wss: WebSocketServer): PublicOfficeUser[] {
  const users: PublicOfficeUser[] = [];
  for (const client of wss.clients) {
    const meta = (client as WebSocket & { __office?: OfficeClient }).__office;
    if (!meta?.joined || client.readyState !== wsCjs.OPEN) continue;
    users.push(toPublicUser(meta));
  }
  return users;
}

function broadcastRoster(wss: WebSocketServer): void {
  broadcast(wss, { type: "roster", users: listUsers(wss) });
}

function toPublicUser(meta: OfficeClient): PublicOfficeUser {
  return {
    id: meta.id,
    handle: meta.handle,
    wallet: meta.wallet,
    displayName: meta.displayName,
    kind: meta.kind,
    color: meta.color,
    x: meta.x,
    y: meta.y,
  };
}

function broadcast(wss: WebSocketServer, obj: unknown, except?: WebSocket): void {
  const packet = JSON.stringify(obj);
  for (const client of wss.clients) {
    if (client === except || client.readyState !== wsCjs.OPEN) continue;
    const meta = (client as WebSocket & { __office?: OfficeClient }).__office;
    if (!meta?.joined) continue;
    try {
      client.send(packet);
    } catch {
      /* ignore */
    }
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

function sanitizeHandle(value: string): string {
  const cleaned = value.replace(/^@+/, "").replace(/[^a-zA-Z0-9_]/g, "").slice(0, MAX_HANDLE);
  if (cleaned) return cleaned;
  return `intern${Math.floor(1000 + Math.random() * 9000)}`;
}

export async function evaluateOfficeAccess(walletInput: string): Promise<OfficeAccess> {
  const wallet = new PublicKey(walletInput.trim()).toBase58();
  const [hasDbBadge, hasOnChainBadge, holdings, price] = await Promise.all([
    Promise.resolve(hasMintedBadgeForWallet(wallet)),
    walletHasOnChainPrintrnBadge(wallet),
    getHoldings(wallet),
    getPrintrnPriceUsd(),
  ]);
  const usdValue = holdings.totalPrintrn * price.usd;
  const hasBadge = hasDbBadge || hasOnChainBadge;
  const tokenEligible = usdValue >= env.gateUsdThreshold;
  return {
    wallet,
    eligible: hasBadge || tokenEligible,
    reason: hasBadge ? "badge" : tokenEligible ? "token" : "none",
    hasBadge,
    tokenEligible,
    usdValue,
    thresholdUsd: env.gateUsdThreshold,
    priceUsd: price.usd,
    walletPrintrn: holdings.walletPrintrn,
    stakedPrintrn: holdings.stakedPrintrn,
    totalPrintrn: holdings.totalPrintrn,
  };
}

function sanitizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, MAX_CHAT_TEXT);
}

function clampNumber(
  value: number,
  min: number,
  max: number,
  fallback: number,
): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function spawnPoint(handle: string): { x: number; y: number } {
  const n = hashNumber(handle);
  return {
    x: 24 + (n % 48),
    y: 44 + (Math.floor(n / 7) % 32),
  };
}

function pickColor(handle: string): string {
  const colors = ["#4f46e5", "#ef4444", "#f59e0b", "#10b981", "#06b6d4", "#ec4899"];
  return colors[hashNumber(handle) % colors.length] ?? colors[0];
}

function hashNumber(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h >>> 0);
}
