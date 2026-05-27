/**
 * Resolve what kind of account the staking-program upgrade authority is:
 *   - System-owned (plain wallet / hot key) -> single-signer rug risk
 *   - Owned by Squads multisig program       -> multisig (still custody risk
 *                                               but distributed; quorum required)
 *   - Owned by some other program            -> opaque, dig deeper
 *
 * Only read-only RPC. No transactions broadcast.
 */
import "dotenv/config";
import { Connection, PublicKey } from "@solana/web3.js";
import { rpcUrl } from "../env.js";

const UPGRADE_AUTHORITY = "MmNayEPNgbWD6GQTR2j75LuR1UUSbLLLouKZk6F4syg";
const STAKING_PROGRAM = "T8HsGYv7sMk3kTnyaRqZrbRPuntYzdh12evXBkprint";
const VAULT_OWNER_PDA = "ExgU8benf2DDpJikJh9KGtAkDHb7y1o4qMuvB8u8TPFo";

const SYSTEM_PROGRAM = "11111111111111111111111111111111";
const SQUADS_V3 = "SMPLecH534NA9acpos4G6x7uf3LWbCAwZQE9e8ZekMu";
const SQUADS_V4 = "SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf";

const conn = new Connection(rpcUrl("mainnet-beta"), { commitment: "confirmed" });

function classify(owner: string): string {
  if (owner === SYSTEM_PROGRAM) {
    return "PLAIN WALLET (System Program owned). Single signer — whoever holds this seed phrase can upgrade the staking program unilaterally.";
  }
  if (owner === SQUADS_V3) {
    return "Squads v3 multisig vault. Upgrades require multisig quorum.";
  }
  if (owner === SQUADS_V4) {
    return "Squads v4 multisig vault. Upgrades require multisig quorum.";
  }
  return `OPAQUE — owned by program ${owner}. Could be a custom multisig, governance, or anything else; manual inspection required.`;
}

async function probe(label: string, pubkey: string): Promise<void> {
  const info = await conn.getAccountInfo(new PublicKey(pubkey), "confirmed");
  if (!info) {
    console.log(`\n=== ${label} ===\n${pubkey}\nDOES NOT EXIST on mainnet (no on-chain account). ` +
      `For an upgrade authority this is fine — it just means the key has never paid rent.`);
    return;
  }
  const owner = info.owner.toBase58();
  console.log(`\n=== ${label} ===`);
  console.log(JSON.stringify(
    {
      pubkey,
      owner,
      lamports: info.lamports,
      executable: info.executable,
      dataLength: info.data.length,
      classification: classify(owner),
    },
    null,
    2,
  ));
}

async function pdaCounts(): Promise<void> {
  const programId = new PublicKey(STAKING_PROGRAM);
  // Just count how many accounts the staking program owns and show a small sample.
  const accts = await conn.getProgramAccounts(programId, {
    commitment: "confirmed",
    dataSlice: { offset: 0, length: 0 },
  });
  console.log(`\n=== staking-program PDAs ===`);
  console.log(`Total accounts owned by ${STAKING_PROGRAM}: ${accts.length}`);
  console.log(`First 5 sample pubkeys:`);
  for (const a of accts.slice(0, 5)) {
    console.log(`  ${a.pubkey.toBase58()} (lamports=${a.account.lamports})`);
  }
  const vaultPdaSeen = accts.some((a) => a.pubkey.toBase58() === VAULT_OWNER_PDA);
  console.log(`Vault PDA ${VAULT_OWNER_PDA} present in this set: ${vaultPdaSeen}`);
}

async function main(): Promise<void> {
  console.log("[pen-test] Upgrade authority + staking-program PDA classification");
  await probe("upgrade-authority", UPGRADE_AUTHORITY);
  await pdaCounts();
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error("[pen-test] FAILED:", err);
    process.exit(1);
  },
);
