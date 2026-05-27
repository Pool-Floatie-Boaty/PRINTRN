/**
 * Read-only on-chain authority probe for the PRINTRN staking vault pen test.
 *
 * Inspects:
 *   - Vault token account (owner, mint, amount, delegate, closeAuthority, state)
 *   - Vault PDA owner (which program custodies it)
 *   - Owning program's BPF Upgradeable Loader programdata (upgrade authority)
 *   - $PRINTRN mint account (mintAuthority, freezeAuthority, decimals,
 *     token program / Token-2022 extensions)
 *
 * Sends ZERO transactions. Pure JSON-RPC reads via the Helius mainnet endpoint
 * configured in api/.env. Output is structured JSON printed to stdout so the
 * pen-test report can quote it verbatim.
 */
import "dotenv/config";
import {
  Connection,
  PublicKey,
  type AccountInfo,
  type ParsedAccountData,
} from "@solana/web3.js";
import { rpcUrl } from "../env.js";

const VAULT_TOKEN_ACCOUNT = "EvV7MWQbK4kdLJ7SgZAnbevueNuuQAGJp3nYX2NfN2e6";
const VAULT_OWNER_PDA = "ExgU8benf2DDpJikJh9KGtAkDHb7y1o4qMuvB8u8TPFo";
const PRINTRN_MINT = "J5shYr3Gnxu4VzsVmEV6f5v9pMYGg42U5kURAtxNbrrr";

const SPL_TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const BPF_UPGRADEABLE_LOADER = "BPFLoaderUpgradeab1e11111111111111111111111";
const BPF_LOADER_V2 = "BPFLoader2111111111111111111111111111111111";
const BPF_LOADER_V1 = "BPFLoader1111111111111111111111111111111111";
const NATIVE_LOADER = "NativeLoader1111111111111111111111111111111";

const conn = new Connection(rpcUrl("mainnet-beta"), { commitment: "confirmed" });

type Json = Record<string, unknown> | unknown[] | string | number | boolean | null;

function jprint(label: string, value: Json): void {
  console.log(`\n=== ${label} ===`);
  console.log(JSON.stringify(value, null, 2));
}

async function probeAccount(
  label: string,
  pubkey: string,
): Promise<AccountInfo<Buffer | ParsedAccountData> | null> {
  const info = await conn.getParsedAccountInfo(new PublicKey(pubkey), "confirmed");
  const v = info.value;
  if (!v) {
    jprint(label, { pubkey, exists: false });
    return null;
  }
  const data = v.data as ParsedAccountData | Buffer;
  const isParsed = !Buffer.isBuffer(data);
  jprint(label, {
    pubkey,
    exists: true,
    owner: v.owner.toBase58(),
    lamports: v.lamports,
    executable: v.executable,
    rentEpoch: v.rentEpoch,
    dataKind: isParsed ? "parsed" : "raw-buffer",
    parsed: isParsed ? (data as ParsedAccountData).parsed : null,
    rawLength: Buffer.isBuffer(data) ? data.length : (data as ParsedAccountData).space ?? null,
  });
  return v;
}

async function probeProgramUpgradeAuthority(programId: string): Promise<void> {
  const info = await conn.getAccountInfo(new PublicKey(programId), "confirmed");
  if (!info) {
    jprint("program-account", { programId, exists: false });
    return;
  }
  const owner = info.owner.toBase58();
  jprint("program-account", {
    programId,
    owner,
    executable: info.executable,
    lamports: info.lamports,
    dataLength: info.data.length,
  });

  if (owner === BPF_UPGRADEABLE_LOADER) {
    if (info.data.length < 36) {
      jprint("program-data-pointer", {
        programId,
        error: "program account too short to contain ProgramData address",
      });
      return;
    }
    const programDataAddress = new PublicKey(info.data.subarray(4, 36));
    const pdInfo = await conn.getAccountInfo(programDataAddress, "confirmed");
    if (!pdInfo) {
      jprint("program-data", {
        programId,
        programDataAddress: programDataAddress.toBase58(),
        exists: false,
      });
      return;
    }
    if (pdInfo.data.length < 45) {
      jprint("program-data", {
        programId,
        programDataAddress: programDataAddress.toBase58(),
        error: "ProgramData too short",
        dataLength: pdInfo.data.length,
      });
      return;
    }
    const slot = pdInfo.data.readBigUInt64LE(4);
    const upgradeAuthorityPresent = pdInfo.data.readUInt8(12) === 1;
    const upgradeAuthority = upgradeAuthorityPresent
      ? new PublicKey(pdInfo.data.subarray(13, 45)).toBase58()
      : null;
    jprint("program-data", {
      programId,
      programDataAddress: programDataAddress.toBase58(),
      lastDeployedSlot: slot.toString(),
      upgradeAuthorityPresent,
      upgradeAuthority,
      verdict: upgradeAuthorityPresent
        ? "UPGRADEABLE — single key (or multisig) controls program logic"
        : "IMMUTABLE — upgrade authority renounced; program code cannot change",
      dataLength: pdInfo.data.length,
    });
  } else if (owner === BPF_LOADER_V2 || owner === BPF_LOADER_V1) {
    jprint("program-data", {
      programId,
      verdict: "IMMUTABLE — deployed via legacy BPFLoader (no upgrade slot)",
      ownerLoader: owner,
    });
  } else if (owner === NATIVE_LOADER) {
    jprint("program-data", {
      programId,
      verdict: "NATIVE program (loaded by validator binary)",
      ownerLoader: owner,
    });
  } else {
    jprint("program-data", {
      programId,
      verdict: `UNKNOWN owner ${owner} — not a recognised program loader`,
    });
  }
}

async function probeMintExtensions(mintAccount: AccountInfo<Buffer | ParsedAccountData>): Promise<void> {
  const data = mintAccount.data;
  if (Buffer.isBuffer(data)) {
    jprint("mint-extensions", { note: "mint account returned raw buffer; extensions parse skipped" });
    return;
  }
  const parsed = (data as ParsedAccountData).parsed as { type?: string; info?: Record<string, unknown> } | undefined;
  const info = parsed?.info ?? {};
  const extensions = (info as Record<string, unknown>).extensions ?? null;
  jprint("mint-extensions", {
    parsedType: parsed?.type ?? null,
    extensions,
    note: extensions
      ? "Token-2022 extensions present — review each (esp. PermanentDelegate / TransferHook / ConfidentialTransfer)"
      : "No Token-2022 extensions reported (consistent with classic SPL Token)",
  });
}

async function main(): Promise<void> {
  console.log("[pen-test] PRINTRN vault on-chain authority probe (read-only)");
  console.log(`[pen-test] RPC: ${rpcUrl("mainnet-beta").replace(/api-key=.*/, "api-key=REDACTED")}`);

  const vaultTokenAcct = await probeAccount("vault-token-account", VAULT_TOKEN_ACCOUNT);
  let owningProgramFromVault: string | null = null;
  if (vaultTokenAcct) {
    owningProgramFromVault = vaultTokenAcct.owner.toBase58();
  }

  const vaultPda = await probeAccount("vault-pda-owner", VAULT_OWNER_PDA);
  let pdaOwningProgram: string | null = null;
  if (vaultPda) {
    pdaOwningProgram = vaultPda.owner.toBase58();
  }

  const mintAcct = await probeAccount("printrn-mint", PRINTRN_MINT);
  if (mintAcct) {
    await probeMintExtensions(mintAcct);
    const mintTokenProgram = mintAcct.owner.toBase58();
    const mintProgramVerdict =
      mintTokenProgram === SPL_TOKEN_PROGRAM
        ? "Classic SPL Token"
        : mintTokenProgram === TOKEN_2022_PROGRAM
          ? "Token-2022 (extensions matter — see above)"
          : `UNKNOWN token program ${mintTokenProgram}`;
    jprint("mint-token-program", { tokenProgram: mintTokenProgram, verdict: mintProgramVerdict });
  }

  const ownerCandidates = new Set<string>();
  if (owningProgramFromVault) ownerCandidates.add(owningProgramFromVault);
  if (pdaOwningProgram) ownerCandidates.add(pdaOwningProgram);

  for (const programId of ownerCandidates) {
    if (
      programId === SPL_TOKEN_PROGRAM ||
      programId === TOKEN_2022_PROGRAM ||
      programId === "11111111111111111111111111111111"
    ) {
      jprint("skip-program-probe", {
        programId,
        reason: "well-known system / token program; not the staking program",
      });
      continue;
    }
    await probeProgramUpgradeAuthority(programId);
  }

  jprint("summary-references", {
    vaultTokenAccount: VAULT_TOKEN_ACCOUNT,
    vaultOwnerPda: VAULT_OWNER_PDA,
    printrnMint: PRINTRN_MINT,
    note: "Cross-check pubkeys against api/.env PRINTRN_* values.",
  });
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error("[pen-test] FAILED:", err);
    process.exit(1);
  },
);
