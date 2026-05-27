import {
  Connection,
  PublicKey,
  Transaction,
  type AccountInfo,
  type ParsedAccountData,
  type ParsedTransactionWithMeta,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  createAssociatedTokenAccountIdempotentInstruction,
  createBurnCheckedInstruction,
  createTransferCheckedInstruction,
} from "@solana/spl-token";
import { env, rpcUrl } from "./env.js";
import {
  getStakedBalanceRow,
  getWalletHoldingsCache,
  recordWalletHoldingsCache,
} from "./db.js";

const printrnConnection = new Connection(rpcUrl(env.printrn.network), {
  commitment: "confirmed",
});

const nftConnection = new Connection(rpcUrl(env.nft.network), {
  commitment: "confirmed",
});

export function getPrintrnConnection(): Connection {
  return printrnConnection;
}

export function getNftConnection(): Connection {
  return nftConnection;
}

export interface HoldingsBreakdown {
  walletPrintrn: number;
  stakedPrintrn: number;
  totalPrintrn: number;
  decimals: number;
  tokenProgramId: string;
}

const HOLDINGS_CACHE_TTL_MS = 15 * 60_000;
/** Zeros are often "just bought" or RPC quirks — do not freeze them for 15 minutes. */
const HOLDINGS_ZERO_CACHE_TTL_MS = 30_000;
const HOLDINGS_INFLIGHT = new Map<string, Promise<HoldingsBreakdown>>();
const BURN_CACHE_TTL_MS = 60 * 60_000;
const BURN_SCAN_SIGNATURE_LIMIT = 2_000;
const BURN_SCAN_BATCH_SIZE = 10;
const BURN_BY_WALLET_CACHE = new Map<string, { value: number; fetchedAt: number }>();
const BURN_BY_WALLET_INFLIGHT = new Map<string, Promise<number>>();
const SOLANA_INCINERATOR = "1nc1nerator11111111111111111111111111111111";

export async function getHoldings(
  walletAddress: string,
): Promise<HoldingsBreakdown> {
  const wallet = new PublicKey(walletAddress);
  const key = wallet.toBase58();
  const cached = getWalletHoldingsCache(key);
  if (cached) {
    const age = Date.now() - cached.fetched_at;
    if (age < HOLDINGS_CACHE_TTL_MS) {
      const zeroish = cached.total_printrn <= 1e-12;
      if (!zeroish || age < HOLDINGS_ZERO_CACHE_TTL_MS) {
        return holdingsFromCache(cached);
      }
    }
  }

  const inflight = HOLDINGS_INFLIGHT.get(key);
  if (inflight) return inflight;

  const lookup = getLiveHoldings(wallet)
    .then((holdings) => {
      recordWalletHoldingsCache({
        wallet: key,
        walletPrintrn: holdings.walletPrintrn,
        stakedPrintrn: holdings.stakedPrintrn,
        totalPrintrn: holdings.totalPrintrn,
        decimals: holdings.decimals,
        tokenProgramId: holdings.tokenProgramId,
      });
      return holdings;
    })
    .catch((err) => {
      if (cached) {
        console.warn("[printrn] using stale holdings cache after RPC error:", err);
        return holdingsFromCache(cached);
      }
      throw err;
    })
    .finally(() => {
      HOLDINGS_INFLIGHT.delete(key);
    });

  HOLDINGS_INFLIGHT.set(key, lookup);
  return lookup;
}

export async function getBurnedByWalletUi(walletAddress: string): Promise<number> {
  const wallet = new PublicKey(walletAddress);
  const key = wallet.toBase58();
  const cached = BURN_BY_WALLET_CACHE.get(key);
  if (cached && Date.now() - cached.fetchedAt < BURN_CACHE_TTL_MS) {
    return cached.value;
  }

  const inflight = BURN_BY_WALLET_INFLIGHT.get(key);
  if (inflight) return inflight;

  const lookup = scanBurnedByWallet(wallet)
    .then((value) => {
      BURN_BY_WALLET_CACHE.set(key, { value, fetchedAt: Date.now() });
      return value;
    })
    .catch((err) => {
      console.warn("[printrn] burn scan failed:", err);
      return cached ? cached.value : 0;
    })
    .finally(() => {
      BURN_BY_WALLET_INFLIGHT.delete(key);
    });

  BURN_BY_WALLET_INFLIGHT.set(key, lookup);
  return lookup;
}

async function scanBurnedByWallet(wallet: PublicKey): Promise<number> {
  const incinerated = await scanIncineratorTransfersByWallet(wallet);
  if (incinerated > 0) return incinerated;
  return scanBurnInstructionsByWallet(wallet);
}

async function scanIncineratorTransfersByWallet(wallet: PublicKey): Promise<number> {
  const key = wallet.toBase58();
  let before: string | undefined;
  let total = 0;

  for (let page = 0; page < 20; page += 1) {
    const url = new URL(`https://api.helius.xyz/v0/addresses/${key}/transactions`);
    url.searchParams.set("api-key", env.helius.apiKey);
    url.searchParams.set("limit", "100");
    if (before) url.searchParams.set("before", before);

    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Helius enhanced transactions failed: ${res.status}`);
    }
    const txs = (await res.json()) as any[];
    if (!Array.isArray(txs) || txs.length === 0) break;

    for (const tx of txs) {
      for (const transfer of tx.tokenTransfers ?? []) {
        if (transfer?.mint !== env.printrn.mint.toBase58()) continue;
        if (transfer?.fromUserAccount !== key) continue;
        if (transfer?.toUserAccount !== SOLANA_INCINERATOR) continue;
        const amount = Number(transfer.tokenAmount ?? 0);
        if (Number.isFinite(amount) && amount > 0) total += amount;
      }
    }

    before = txs[txs.length - 1]?.signature;
    if (txs.length < 100 || !before) break;
  }

  return total;
}

async function scanBurnInstructionsByWallet(wallet: PublicKey): Promise<number> {
  const { decimals } = await getPrintrnMintDetails();
  const signatures: string[] = [];
  let before: string | undefined;

  while (signatures.length < BURN_SCAN_SIGNATURE_LIMIT) {
    const page = await printrnConnection.getSignaturesForAddress(wallet, {
      limit: Math.min(1000, BURN_SCAN_SIGNATURE_LIMIT - signatures.length),
      before,
    });
    if (!page.length) break;
    signatures.push(...page.map((sig) => sig.signature));
    before = page[page.length - 1]?.signature;
    if (page.length < 1000) break;
  }

  let burnedRaw = 0n;
  for (let i = 0; i < signatures.length; i += BURN_SCAN_BATCH_SIZE) {
    const chunk = signatures.slice(i, i + BURN_SCAN_BATCH_SIZE);
    const txs = await printrnConnection.getParsedTransactions(chunk, {
      maxSupportedTransactionVersion: 0,
    });
    for (const tx of txs) {
      if (!tx || tx.meta?.err) continue;
      burnedRaw += readParsedBurnInstructionAmount(tx, wallet, env.printrn.mint);
    }
  }

  return Number(burnedRaw) / 10 ** decimals;
}

function readParsedBurnInstructionAmount(
  tx: ParsedTransactionWithMeta,
  wallet: PublicKey,
  mint: PublicKey,
): bigint {
  const targetWallet = wallet.toBase58();
  const targetMint = mint.toBase58();
  let raw = 0n;

  function accountKeyAt(index: number): string {
    const key = tx.transaction.message.accountKeys[index] as any;
    return key?.pubkey?.toBase58?.() ?? key?.pubkey ?? key?.toBase58?.() ?? String(key ?? "");
  }

  function accountIndex(account: string): number {
    return tx.transaction.message.accountKeys.findIndex(
      (_key, index) => accountKeyAt(index) === account,
    );
  }

  function tokenBalanceMeta(account: string): { owner: string; mint: string } | null {
    const index = accountIndex(account);
    if (index < 0) return null;
    const balances = [
      ...(tx.meta?.preTokenBalances ?? []),
      ...(tx.meta?.postTokenBalances ?? []),
    ];
    for (const balance of balances) {
      if (balance.accountIndex !== index) continue;
      if (balance.mint !== targetMint) continue;
      return { owner: balance.owner ?? "", mint: balance.mint };
    }
    return null;
  }

  function parsedAmountRaw(info: any): bigint {
    const amount = info?.tokenAmount?.amount ?? info?.amount;
    if (amount == null) return 0n;
    return BigInt(String(amount));
  }

  function visit(ix: any) {
    const parsed = ix?.parsed;
    if (!parsed) return;
    const info = parsed.info ?? {};
    const type = String(parsed.type ?? "").toLowerCase();

    if (type === "burn" || type === "burnchecked") {
      if (info.mint !== targetMint) return;
      const accountOwner = tokenBalanceMeta(info.account)?.owner ?? "";
      const authority = info.authority ?? info.owner;
      if (authority !== targetWallet && accountOwner !== targetWallet) return;
      raw += parsedAmountRaw(info);
      return;
    }

    if (type !== "transfer" && type !== "transferchecked") return;

    const sourceMeta = tokenBalanceMeta(info.source);
    const destinationMeta = tokenBalanceMeta(info.destination);
    const mintMatches =
      info.mint === targetMint ||
      sourceMeta?.mint === targetMint ||
      destinationMeta?.mint === targetMint;
    if (!mintMatches) return;

    if (
      sourceMeta?.owner === targetWallet &&
      destinationMeta?.owner === SOLANA_INCINERATOR
    ) {
      raw += parsedAmountRaw(info);
    }
  }

  for (const ix of tx.transaction.message.instructions) visit(ix);
  for (const inner of tx.meta?.innerInstructions ?? []) {
    for (const ix of inner.instructions) visit(ix);
  }

  return raw;
}

async function getLiveHoldings(wallet: PublicKey): Promise<HoldingsBreakdown> {
  const mint = env.printrn.mint;

  const mintInfo = await printrnConnection.getParsedAccountInfo(mint);
  const tokenProgramId =
    mintInfo.value?.owner.toBase58() ?? TOKEN_PROGRAM_ID.toBase58();
  const decimals = readMintDecimals(mintInfo.value);

  const tokenProgramPk =
    tokenProgramId === TOKEN_2022_PROGRAM_ID.toBase58()
      ? TOKEN_2022_PROGRAM_ID
      : TOKEN_PROGRAM_ID;

  const seen = new Set<string>();
  let walletBalance = 0;

  function ingestParsedTokenAccount(
    pubkey: PublicKey,
    account: AccountInfo<Buffer | ParsedAccountData>,
  ) {
    const pk = pubkey.toBase58();
    if (seen.has(pk)) return;
    const data = account.data as ParsedAccountData | undefined;
    const info = (data as any)?.parsed?.info;
    if (!info || info.mint !== mint.toBase58()) return;
    const ui = Number(info?.tokenAmount?.uiAmount ?? 0);
    if (!Number.isFinite(ui)) return;
    seen.add(pk);
    walletBalance += ui;
  }

  // `getTokenAccountsByOwner({ mint })` often omits Token-2022 accounts on
  // public RPCs. Always read the canonical ATA for the mint's program first.
  try {
    const ata = getAssociatedTokenAddressSync(
      mint,
      wallet,
      false,
      tokenProgramPk,
    );
    const ataInfo = await printrnConnection.getParsedAccountInfo(ata);
    if (ataInfo.value) {
      ingestParsedTokenAccount(ata, ataInfo.value);
    }
  } catch {
    // ATA missing is normal for wallets that never held the mint.
  }

  const accounts = await printrnConnection.getParsedTokenAccountsByOwner(
    wallet,
    { mint },
  );
  for (const { pubkey, account } of accounts.value) {
    ingestParsedTokenAccount(pubkey, account);
  }

  const stakedBalance = await getStakedBalance(wallet);

  return {
    walletPrintrn: walletBalance,
    stakedPrintrn: stakedBalance,
    totalPrintrn: walletBalance + stakedBalance,
    decimals,
    tokenProgramId,
  };
}

function holdingsFromCache(row: {
  wallet_printrn: number;
  staked_printrn: number;
  total_printrn: number;
  decimals: number;
  token_program_id: string;
}): HoldingsBreakdown {
  return {
    walletPrintrn: row.wallet_printrn,
    stakedPrintrn: row.staked_printrn,
    totalPrintrn: row.total_printrn,
    decimals: row.decimals,
    tokenProgramId: row.token_program_id,
  };
}

// Stake balances are primarily served from the vault indexer (see
// ./stakingIndexer.ts), which walks the vault token account's tx history in
// the background and persists per-wallet stake totals into staked_balances.
// That makes per-user lookups an O(1) DB hit instead of a per-wallet Helius
// scan.
//
// Fallback for wallets the indexer hasn't observed yet: we walk the wallet's
// own recent history and diff vs the vault. This is the legacy expensive
// path; we cap it tightly so a hot wallet can't melt Helius. The fallback's
// result is cached for 15 minutes and also written through the indexed
// table so subsequent reads stay cheap.
const STAKED_CACHE = new Map<string, { value: number; fetchedAt: number }>();
const STAKED_INFLIGHT = new Map<string, Promise<number>>();
const STAKED_CACHE_TTL_MS = 15 * 60_000;
const MAX_STAKE_SIGNATURES = 250;
const STAKE_BATCH_SIZE = 10;

async function getStakedBalance(wallet: PublicKey): Promise<number> {
  const key = wallet.toBase58();

  // Indexer-served path: any positive indexed total is authoritative. Zero
  // indexed totals fall through to the wallet-history fallback because the
  // indexer may simply not have observed this wallet yet (e.g., during the
  // initial backfill or right after deploy).
  const indexed = getStakedBalanceRow(key);
  if (indexed && indexed.staked_ui > 1e-9) {
    return indexed.staked_ui;
  }

  const cached = STAKED_CACHE.get(key);
  if (cached && Date.now() - cached.fetchedAt < STAKED_CACHE_TTL_MS) {
    return cached.value;
  }
  const inflight = STAKED_INFLIGHT.get(key);
  if (inflight) return inflight;

  const scan = scanStakedBalance(wallet)
    .then((value) => {
      STAKED_CACHE.set(key, { value, fetchedAt: Date.now() });
      return value;
    })
    .catch((err) => {
      console.warn("[printrn] stake scan failed:", err);
      const prior = STAKED_CACHE.get(key);
      return prior ? prior.value : 0;
    })
    .finally(() => {
      STAKED_INFLIGHT.delete(key);
    });

  STAKED_INFLIGHT.set(key, scan);
  return scan;
}

async function scanStakedBalance(wallet: PublicKey): Promise<number> {
  const vaultOwner = env.printrn.stakingVaultOwner;
  const since = oldestSignaturesSearchTime();

  const sigs = await printrnConnection.getSignaturesForAddress(wallet, {
    limit: MAX_STAKE_SIGNATURES,
  });

  const signatures: string[] = [];
  for (const sig of sigs) {
    if (since && (sig.blockTime ?? 0) < since) break;
    signatures.push(sig.signature);
  }

  let net = 0;
  for (let i = 0; i < signatures.length; i += STAKE_BATCH_SIZE) {
    const chunk = signatures.slice(i, i + STAKE_BATCH_SIZE);
    const txs = await printrnConnection.getParsedTransactions(chunk, {
      maxSupportedTransactionVersion: 0,
    });
    for (const tx of txs) {
      if (!tx) continue;
      net += stakeDeltaFromTx(tx, wallet, vaultOwner, env.printrn.mint);
    }
  }
  return Math.max(net, 0);
}

function stakeDeltaFromTx(
  tx: ParsedTransactionWithMeta,
  wallet: PublicKey,
  vaultOwner: PublicKey,
  mint: PublicKey,
): number {
  if (!tx.meta) return 0;
  const pre = tx.meta.preTokenBalances ?? [];
  const post = tx.meta.postTokenBalances ?? [];
  const map = new Map<string, { pre: number; post: number; owner: string }>();
  const key = (i: number, owner: string) => `${i}:${owner}`;

  for (const b of pre) {
    if (b.mint !== mint.toBase58()) continue;
    map.set(key(b.accountIndex, b.owner ?? ""), {
      pre: Number(b.uiTokenAmount.uiAmountString ?? 0),
      post: 0,
      owner: b.owner ?? "",
    });
  }
  for (const b of post) {
    if (b.mint !== mint.toBase58()) continue;
    const k = key(b.accountIndex, b.owner ?? "");
    const cur = map.get(k) ?? { pre: 0, post: 0, owner: b.owner ?? "" };
    cur.post = Number(b.uiTokenAmount.uiAmountString ?? 0);
    cur.owner = b.owner ?? "";
    map.set(k, cur);
  }

  let walletDelta = 0;
  let vaultDelta = 0;
  for (const v of map.values()) {
    const delta = v.post - v.pre;
    if (v.owner === wallet.toBase58()) walletDelta += delta;
    if (v.owner === vaultOwner.toBase58()) vaultDelta += delta;
  }

  // A stake: wallet drops X, vault rises X.
  if (walletDelta < -1e-9 && vaultDelta > 1e-9) {
    return Math.min(-walletDelta, vaultDelta);
  }
  // An unstake: wallet rises X, vault drops X.
  if (walletDelta > 1e-9 && vaultDelta < -1e-9) {
    return -Math.min(walletDelta, -vaultDelta);
  }
  return 0;
}

function oldestSignaturesSearchTime(): number | null {
  // Limit history to ~1 year for safety; can be extended later.
  return Math.floor(Date.now() / 1000) - 365 * 24 * 3600;
}

function readMintDecimals(info: unknown): number {
  if (!info || typeof info !== "object") return 9;
  const data = (info as { data: unknown }).data;
  if (data && typeof data === "object" && "parsed" in data) {
    const parsed = (data as any).parsed;
    if (parsed?.info?.decimals != null) {
      return Number(parsed.info.decimals);
    }
  }
  return 9;
}

export async function getPrintrnSupplyUi(): Promise<number> {
  const supply = await printrnConnection.getTokenSupply(env.printrn.mint);
  return supply.value.uiAmount ?? 0;
}

async function getPrintrnMintDetails(): Promise<{
  decimals: number;
  tokenProgramId: typeof TOKEN_PROGRAM_ID;
}> {
  const account = await printrnConnection.getParsedAccountInfo(env.printrn.mint);
  const owner = account.value?.owner;
  const tokenProgramId =
    owner?.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
  const parsed = account.value?.data as ParsedAccountData | undefined;
  const decimals =
    typeof parsed?.parsed?.info?.decimals === "number"
      ? parsed.parsed.info.decimals
      : (await printrnConnection.getTokenSupply(env.printrn.mint)).value.decimals;
  return { decimals, tokenProgramId };
}

export async function getStakingVaultBalanceUi(): Promise<number> {
  const bal = await printrnConnection.getTokenAccountBalance(
    env.printrn.stakingVaultTokenAccount,
  );
  return bal.value.uiAmount ?? 0;
}

export async function buildPrintrnTransferTransaction(input: {
  payer: PublicKey;
  recipientWallet: PublicKey;
  uiAmount: number;
}): Promise<{
  transaction: Transaction;
  expectedRaw: bigint;
  decimals: number;
  tokenProgramId: string;
  recipientTokenAccount: string;
}> {
  if (!Number.isFinite(input.uiAmount) || input.uiAmount <= 0) {
    throw new Error("Invalid PRINTRN payment amount");
  }
  const { decimals, tokenProgramId } = await getPrintrnMintDetails();
  const sourceAta = getAssociatedTokenAddressSync(
    env.printrn.mint,
    input.payer,
    false,
    tokenProgramId,
  );
  const recipientAta = getAssociatedTokenAddressSync(
    env.printrn.mint,
    input.recipientWallet,
    false,
    tokenProgramId,
  );
  const expectedRaw = BigInt(Math.round(input.uiAmount * 10 ** decimals));
  const { blockhash, lastValidBlockHeight } =
    await printrnConnection.getLatestBlockhash("confirmed");
  const tx = new Transaction({
    feePayer: input.payer,
    blockhash,
    lastValidBlockHeight,
  });
  tx.add(
    createAssociatedTokenAccountIdempotentInstruction(
      input.payer,
      recipientAta,
      input.recipientWallet,
      env.printrn.mint,
      tokenProgramId,
    ),
    createTransferCheckedInstruction(
      sourceAta,
      env.printrn.mint,
      recipientAta,
      input.payer,
      expectedRaw,
      decimals,
      [],
      tokenProgramId,
    ),
  );
  return {
    transaction: tx,
    expectedRaw,
    decimals,
    tokenProgramId: tokenProgramId.toBase58(),
    recipientTokenAccount: recipientAta.toBase58(),
  };
}

export async function submitAndConfirmPrintrnTransfer(input: {
  serializedTx: Buffer;
  payer: PublicKey;
  recipientWallet: PublicKey;
  expectedRaw: bigint;
}): Promise<{ signature: string; confirmedRaw: bigint }> {
  const signature = await printrnConnection.sendRawTransaction(
    input.serializedTx,
    {
      skipPreflight: false,
      maxRetries: 5,
    },
  );
  await printrnConnection.confirmTransaction(signature, "confirmed");

  const tx = await printrnConnection.getParsedTransaction(signature, {
    maxSupportedTransactionVersion: 0,
  });
  if (!tx) throw new Error("Payment transaction not found after confirmation");
  if (tx.meta?.err) {
    throw new Error(`Payment failed on-chain: ${JSON.stringify(tx.meta.err)}`);
  }

  const confirmedRaw = readTransferAmount(
    tx,
    input.payer,
    input.recipientWallet,
    env.printrn.mint,
  );
  if (confirmedRaw < input.expectedRaw) {
    throw new Error(
      `Payment amount ${confirmedRaw} less than expected ${input.expectedRaw}`,
    );
  }
  return { signature, confirmedRaw };
}

export async function buildBurnTransaction(input: {
  payer: PublicKey;
  burnUiAmount: number;
  decimals: number;
  tokenProgramId: string;
}): Promise<Transaction> {
  const programId =
    input.tokenProgramId === TOKEN_2022_PROGRAM_ID.toBase58()
      ? TOKEN_2022_PROGRAM_ID
      : TOKEN_PROGRAM_ID;
  const ata = getAssociatedTokenAddressSync(
    env.printrn.mint,
    input.payer,
    false,
    programId,
  );
  const rawAmount = BigInt(
    Math.round(input.burnUiAmount * 10 ** input.decimals),
  );

  const ix = createBurnCheckedInstruction(
    ata,
    env.printrn.mint,
    input.payer,
    rawAmount,
    input.decimals,
    [],
    programId,
  );

  const { blockhash, lastValidBlockHeight } =
    await printrnConnection.getLatestBlockhash("confirmed");
  const tx = new Transaction({
    feePayer: input.payer,
    blockhash,
    lastValidBlockHeight,
  });
  tx.add(ix);
  return tx;
}

export async function submitAndConfirmBurn(input: {
  serializedTx: Buffer;
  payer: PublicKey;
  expectedBurnRaw: bigint;
}): Promise<{ signature: string; confirmedBurnRaw: bigint }> {
  const signature = await printrnConnection.sendRawTransaction(
    input.serializedTx,
    {
      skipPreflight: false,
      maxRetries: 5,
    },
  );
  await printrnConnection.confirmTransaction(signature, "confirmed");

  const tx = await printrnConnection.getParsedTransaction(signature, {
    maxSupportedTransactionVersion: 0,
  });
  if (!tx) throw new Error("Burn transaction not found after confirmation");
  if (tx.meta?.err) {
    throw new Error(`Burn failed on-chain: ${JSON.stringify(tx.meta.err)}`);
  }

  const burnedRaw = readBurnAmount(tx, input.payer, env.printrn.mint);
  if (burnedRaw < input.expectedBurnRaw) {
    throw new Error(
      `Burn amount ${burnedRaw} less than expected ${input.expectedBurnRaw}`,
    );
  }
  return { signature, confirmedBurnRaw: burnedRaw };
}

function readBurnAmount(
  tx: ParsedTransactionWithMeta,
  payer: PublicKey,
  mint: PublicKey,
): bigint {
  if (!tx.meta) return 0n;
  const pre = tx.meta.preTokenBalances ?? [];
  const post = tx.meta.postTokenBalances ?? [];
  let preAmt = 0n;
  let postAmt = 0n;
  for (const b of pre) {
    if (b.mint === mint.toBase58() && b.owner === payer.toBase58()) {
      preAmt += BigInt(b.uiTokenAmount.amount);
    }
  }
  for (const b of post) {
    if (b.mint === mint.toBase58() && b.owner === payer.toBase58()) {
      postAmt += BigInt(b.uiTokenAmount.amount);
    }
  }
  return preAmt > postAmt ? preAmt - postAmt : 0n;
}

function readTransferAmount(
  tx: ParsedTransactionWithMeta,
  payer: PublicKey,
  recipientWallet: PublicKey,
  mint: PublicKey,
): bigint {
  if (!tx.meta) return 0n;
  const pre = tx.meta.preTokenBalances ?? [];
  const post = tx.meta.postTokenBalances ?? [];
  let payerPre = 0n;
  let payerPost = 0n;
  let recipientPre = 0n;
  let recipientPost = 0n;
  for (const b of pre) {
    if (b.mint !== mint.toBase58()) continue;
    if (b.owner === payer.toBase58()) payerPre += BigInt(b.uiTokenAmount.amount);
    if (b.owner === recipientWallet.toBase58()) {
      recipientPre += BigInt(b.uiTokenAmount.amount);
    }
  }
  for (const b of post) {
    if (b.mint !== mint.toBase58()) continue;
    if (b.owner === payer.toBase58()) payerPost += BigInt(b.uiTokenAmount.amount);
    if (b.owner === recipientWallet.toBase58()) {
      recipientPost += BigInt(b.uiTokenAmount.amount);
    }
  }
  const payerDelta = payerPre > payerPost ? payerPre - payerPost : 0n;
  const recipientDelta =
    recipientPost > recipientPre ? recipientPost - recipientPre : 0n;
  return payerDelta < recipientDelta ? payerDelta : recipientDelta;
}
