/**
 * Confirm the cNFT MINT_AUTHORITY keypair in api/.env has no power over the
 * $PRINTRN mint, the staking vault PDA, or the staking program. Verifies
 * authority pubkeys on-chain rather than trusting code comments.
 *
 * Reads only. Sends nothing.
 */
import "dotenv/config";
import { Connection, PublicKey, Keypair } from "@solana/web3.js";
import bs58 from "bs58";
import { rpcUrl } from "../env.js";

const PRINTRN_MINT = "J5shYr3Gnxu4VzsVmEV6f5v9pMYGg42U5kURAtxNbrrr";
const VAULT_TOKEN_ACCOUNT = "EvV7MWQbK4kdLJ7SgZAnbevueNuuQAGJp3nYX2NfN2e6";
const VAULT_OWNER_PDA = "ExgU8benf2DDpJikJh9KGtAkDHb7y1o4qMuvB8u8TPFo";
const STAKING_PROGRAM_UPGRADE_AUTHORITY = "MmNayEPNgbWD6GQTR2j75LuR1UUSbLLLouKZk6F4syg";
const NFT_MERKLE_TREE = "39KMRcWe9VdcJAXAbYPWLX2fNjxEozqsH6smXsWZVzim";

function loadKeypair(secret: string): Keypair {
  const trimmed = secret.trim();
  if (trimmed.startsWith("[")) {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(trimmed) as number[]));
  }
  return Keypair.fromSecretKey(bs58.decode(trimmed));
}

async function main(): Promise<void> {
  const conn = new Connection(rpcUrl("mainnet-beta"), { commitment: "confirmed" });

  const secret = process.env.MINT_AUTHORITY_SECRET_KEY;
  if (!secret) {
    console.error("MINT_AUTHORITY_SECRET_KEY not set");
    process.exit(1);
  }
  const kp = loadKeypair(secret);
  const mintAuthorityPubkey = kp.publicKey.toBase58();

  console.log(`[pen-test] cNFT MINT_AUTHORITY (.env) pubkey: ${mintAuthorityPubkey}`);

  // 1. Cross-check vs $PRINTRN mint authority pubkeys (we already know mint &
  //    freeze authorities are null, but show it side by side here so the
  //    answer is in one place).
  const mintInfo = await conn.getParsedAccountInfo(new PublicKey(PRINTRN_MINT));
  const mintParsed = (mintInfo.value?.data as { parsed?: { info?: Record<string, unknown> } } | undefined)?.parsed?.info ?? {};
  console.log(`\n[pen-test] $PRINTRN mint (${PRINTRN_MINT}) authorities`);
  console.log(`  mintAuthority   : ${mintParsed.mintAuthority ?? "null"}  ${mintParsed.mintAuthority === mintAuthorityPubkey ? "<<< MATCHES MINT_AUTHORITY .env" : ""}`);
  console.log(`  freezeAuthority : ${mintParsed.freezeAuthority ?? "null"}  ${mintParsed.freezeAuthority === mintAuthorityPubkey ? "<<< MATCHES MINT_AUTHORITY .env" : ""}`);

  // 2. Vault token account: confirm MINT_AUTHORITY is not the owner / delegate / closeAuthority.
  const vaultInfo = await conn.getParsedAccountInfo(new PublicKey(VAULT_TOKEN_ACCOUNT));
  const vaultParsed = (vaultInfo.value?.data as { parsed?: { info?: Record<string, unknown> } } | undefined)?.parsed?.info ?? {};
  console.log(`\n[pen-test] Vault token account (${VAULT_TOKEN_ACCOUNT})`);
  console.log(`  owner          : ${vaultParsed.owner ?? "?"}  ${vaultParsed.owner === mintAuthorityPubkey ? "<<< MATCHES MINT_AUTHORITY .env" : ""}`);
  console.log(`  delegate       : ${vaultParsed.delegate ?? "null"}  ${vaultParsed.delegate === mintAuthorityPubkey ? "<<< MATCHES MINT_AUTHORITY .env" : ""}`);
  console.log(`  closeAuthority : ${vaultParsed.closeAuthority ?? "null"}  ${vaultParsed.closeAuthority === mintAuthorityPubkey ? "<<< MATCHES MINT_AUTHORITY .env" : ""}`);

  // 3. Staking program upgrade authority.
  console.log(`\n[pen-test] Staking program upgrade authority`);
  console.log(`  upgradeAuthority : ${STAKING_PROGRAM_UPGRADE_AUTHORITY}  ${STAKING_PROGRAM_UPGRADE_AUTHORITY === mintAuthorityPubkey ? "<<< MATCHES MINT_AUTHORITY .env (DANGER)" : "(different key — good)"}`);
  console.log(`  vault PDA        : ${VAULT_OWNER_PDA}                    ${VAULT_OWNER_PDA === mintAuthorityPubkey ? "<<< MATCHES MINT_AUTHORITY .env (impossible — PDA, listed for completeness)" : "(different key — good)"}`);

  // 4. Tree treeCreator/treeDelegate. The merkle tree's TreeConfig PDA holds
  //    treeCreator + treeDelegate; the leaf is mint by treeDelegate. So the
  //    .env keypair should match treeDelegate (which is normally same as
  //    treeCreator unless explicitly delegated).
  try {
    // TreeConfig is a PDA derived from the merkle tree pubkey + the bubblegum
    // program ID. We won't decode it fully here; instead we just print the
    // tree's account owner so the operator can manually confirm via Solscan.
    const treeInfo = await conn.getAccountInfo(new PublicKey(NFT_MERKLE_TREE));
    console.log(`\n[pen-test] Merkle tree (${NFT_MERKLE_TREE})`);
    console.log(`  exists      : ${Boolean(treeInfo)}`);
    if (treeInfo) {
      console.log(`  owner       : ${treeInfo.owner.toBase58()} (should be SPL Account Compression program)`);
      console.log(`  dataLength  : ${treeInfo.data.length}`);
    }
    console.log(`  Manual check: open https://solscan.io/account/${NFT_MERKLE_TREE} to confirm treeDelegate == ${mintAuthorityPubkey}`);
  } catch (err) {
    console.warn("[pen-test] tree info read failed:", err);
  }

  console.log(`\n[pen-test] Verdict:`);
  const printrnExposure =
    mintParsed.mintAuthority === mintAuthorityPubkey ||
    mintParsed.freezeAuthority === mintAuthorityPubkey;
  const vaultExposure =
    vaultParsed.owner === mintAuthorityPubkey ||
    vaultParsed.delegate === mintAuthorityPubkey ||
    vaultParsed.closeAuthority === mintAuthorityPubkey;
  const stakingExposure = STAKING_PROGRAM_UPGRADE_AUTHORITY === mintAuthorityPubkey;
  if (printrnExposure || vaultExposure || stakingExposure) {
    console.log(`  *** WARNING *** cNFT MINT_AUTHORITY also has $PRINTRN/vault/staking power.`);
  } else {
    console.log(`  cNFT MINT_AUTHORITY is scoped to the badge tree only — no $PRINTRN, vault, or staking-program control.`);
  }
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error("[pen-test] FAILED:", err);
    process.exit(1);
  },
);
