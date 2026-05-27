import crypto from "node:crypto";
import nacl from "tweetnacl";
import bs58 from "bs58";
import { PublicKey } from "@solana/web3.js";

/** Verified Solana wallet sign-in (nonce message), used by office + admin dashboard. */
export interface WalletSignInPayload {
  wallet: string;
  nonce: string;
  expiresAt: number;
  signature: string;
}

export function verifyWalletSignInPayload(input: unknown): WalletSignInPayload {
  if (!input || typeof input !== "object") throw new Error("Invalid auth payload");
  const { wallet, nonce, expiresAt, signature } = input as Record<string, unknown>;
  if (
    typeof wallet !== "string" ||
    typeof nonce !== "string" ||
    typeof expiresAt !== "number" ||
    typeof signature !== "string"
  ) {
    throw new Error("Invalid auth payload shape");
  }
  new PublicKey(wallet);
  if (
    !verifySignature({
      wallet,
      nonce,
      expiresAt,
      signatureBase58: signature,
    })
  ) {
    throw new Error("Invalid wallet signature");
  }
  return { wallet, nonce, expiresAt, signature };
}

interface Nonce {
  value: string;
  expiresAt: number;
}

const NONCES = new Map<string, Nonce>();
const NONCE_TTL_MS = 5 * 60 * 1000;

export function issueNonce(wallet: string): {
  message: string;
  nonce: string;
  expiresAt: number;
} {
  const pub = new PublicKey(wallet);
  cleanup();
  const nonce = crypto.randomBytes(16).toString("hex");
  const expiresAt = Date.now() + NONCE_TTL_MS;
  NONCES.set(pub.toBase58(), { value: nonce, expiresAt });

  const message = buildSignedMessage(pub.toBase58(), nonce, expiresAt);
  return { message, nonce, expiresAt };
}

export function buildSignedMessage(
  wallet: string,
  nonce: string,
  expiresAt: number,
): string {
  return [
    "PRINTRN authentication",
    `Wallet: ${wallet}`,
    `Nonce: ${nonce}`,
    `Expires: ${new Date(expiresAt).toISOString()}`,
    "Sign to verify wallet ownership. No tokens are moved.",
  ].join("\n");
}

export function verifySignature(input: {
  wallet: string;
  signatureBase58: string;
  nonce: string;
  expiresAt: number;
}): boolean {
  const stored = NONCES.get(input.wallet);
  if (!stored) return false;
  if (stored.value !== input.nonce) return false;
  if (stored.expiresAt !== input.expiresAt) return false;
  if (Date.now() > stored.expiresAt) {
    NONCES.delete(input.wallet);
    return false;
  }

  const message = buildSignedMessage(
    input.wallet,
    input.nonce,
    input.expiresAt,
  );
  const messageBytes = new TextEncoder().encode(message);
  const signature = bs58.decode(input.signatureBase58);
  const pub = new PublicKey(input.wallet);
  const ok = nacl.sign.detached.verify(messageBytes, signature, pub.toBytes());
  // Do not delete the nonce on success: the client reuses the same signed
  // payload for gate-check, mint, resync, etc. until expiresAt. Deleting
  // here caused the 2nd request to fail with "Invalid wallet signature".
  return ok;
}

function cleanup(): void {
  const now = Date.now();
  for (const [k, v] of NONCES.entries()) {
    if (v.expiresAt < now) NONCES.delete(k);
  }
}
