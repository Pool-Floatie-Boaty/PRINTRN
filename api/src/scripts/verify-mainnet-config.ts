/**
 * Read-only checks: PRINTRN mint + staking vault, Bubblegum merkle tree + TreeConfig
 * vs MINT_AUTHORITY, optional NFT_COLLECTION_MINT.
 *
 * Run from api/: `npm run verify-mainnet` (compiles with tsc, then node — works
 * from WSL even if node_modules was installed on Windows). Same-platform quick run:
 * `npm run verify-mainnet:dev` (uses tsx; needs correct @esbuild/* for your OS).
 */
import "dotenv/config";
import { Connection, PublicKey } from "@solana/web3.js";
import { getAccount, getMint, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import {
  fetchTreeConfigFromSeeds,
  mplBubblegum,
} from "@metaplex-foundation/mpl-bubblegum";
import { publicKey } from "@metaplex-foundation/umi";
import { env, rpcUrl } from "../env.js";

function pass(msg: string) {
  console.log(`OK   ${msg}`);
}

function die(msg: string): never {
  console.error(`FAIL ${msg}`);
  process.exit(1);
}

function pkEqual(a: { toBase58(): string }, b: { toBase58(): string }) {
  return a.toBase58() === b.toBase58();
}

async function main() {
  if (env.nft.network !== "mainnet-beta" || env.printrn.network !== "mainnet-beta") {
    console.warn(
      `[verify] NFT_NETWORK=${env.nft.network} PRINTRN_NETWORK=${env.printrn.network} (expected mainnet-beta for production office)`,
    );
  }

  const tokenRpc = rpcUrl(env.printrn.network);
  const nftRpc = rpcUrl(env.nft.network);
  const tokenConn = new Connection(tokenRpc, "confirmed");
  const nftConn = new Connection(nftRpc, "confirmed");

  const mintPk = env.printrn.mint;
  const mintAcc = await tokenConn.getAccountInfo(mintPk);
  if (!mintAcc) {
    die(
      `PRINTRN_MINT ${mintPk.toBase58()}: no account (wrong cluster, bad address, or RPC blocked)`,
    );
  }
  const mintOwnerOk =
    mintAcc.owner.equals(TOKEN_PROGRAM_ID) ||
    mintAcc.owner.equals(TOKEN_2022_PROGRAM_ID);
  if (!mintOwnerOk) {
    die(
      `PRINTRN_MINT ${mintPk.toBase58()}: owner is ${mintAcc.owner.toBase58()} (expected legacy Token or Token-2022 program)`,
    );
  }
  const mintProgramId = mintAcc.owner.equals(TOKEN_2022_PROGRAM_ID)
    ? TOKEN_2022_PROGRAM_ID
    : TOKEN_PROGRAM_ID;
  const mintInfo = await getMint(tokenConn, mintPk, "confirmed", mintProgramId).catch(
    (e: unknown) => {
      const msg = e instanceof Error ? e.message : JSON.stringify(e);
      die(`PRINTRN_MINT ${mintPk.toBase58()} unpack: ${msg || String(e)}`);
    },
  );
  if (!mintInfo.isInitialized) die(`PRINTRN_MINT ${mintPk.toBase58()} not initialized`);
  pass(
    `PRINTRN_MINT ${mintPk.toBase58()} (${mintProgramId.equals(TOKEN_2022_PROGRAM_ID) ? "Token-2022" : "legacy Token"}; decimals=${mintInfo.decimals}, supply=${mintInfo.supply})`,
  );

  const vaultPk = env.printrn.stakingVaultTokenAccount;
  const ownerPk = env.printrn.stakingVaultOwner;
  const vault = await getAccount(tokenConn, vaultPk, "confirmed", mintProgramId).catch(
    (e: unknown) => {
      die(
        `PRINTRN_STAKING_VAULT_TOKEN_ACCOUNT ${vaultPk.toBase58()}: ${e instanceof Error ? e.message : String(e)}`,
      );
    },
  );
  if (!pkEqual(vault.mint, mintPk)) {
    die(
      `Vault ATA mint ${vault.mint.toBase58()} !== PRINTRN_MINT ${mintPk.toBase58()}`,
    );
  }
  if (!pkEqual(vault.owner, ownerPk)) {
    die(
      `Vault ATA owner ${vault.owner.toBase58()} !== PRINTRN_STAKING_VAULT_OWNER ${ownerPk.toBase58()}`,
    );
  }
  pass(
    `Staking vault ATA ${vaultPk.toBase58()} (mint + owner match; amount=${vault.amount})`,
  );

  if (!env.nft.merkleTree) die("NFT_MERKLE_TREE is required when NFT_USE_OWN_TREE is true");
  const treeAddr = env.nft.merkleTree;
  const treeWeb3 = new PublicKey(treeAddr.toBase58());
  const rawTree = await nftConn.getAccountInfo(treeWeb3);
  if (!rawTree) die(`NFT_MERKLE_TREE account missing on ${env.nft.network}`);
  pass(`NFT_MERKLE_TREE ${treeAddr.toBase58()} exists (${rawTree.data.length} bytes)`);

  const umi = createUmi(nftRpc).use(mplBubblegum());
  const treeUmi = publicKey(treeAddr.toBase58());
  const tc = await fetchTreeConfigFromSeeds(umi, { merkleTree: treeUmi }).catch((e) => {
    die(`Bubblegum TreeConfig fetch: ${(e as Error).message}`);
  });
  const auth58 = env.nft.mintAuthority.publicKey.toBase58();
  const creator = tc.treeCreator.toString();
  const delegate = tc.treeDelegate.toString();
  if (creator !== auth58 && delegate !== auth58) {
    die(
      `MINT_AUTHORITY ${auth58} is neither treeCreator (${creator}) nor treeDelegate (${delegate})`,
    );
  }
  pass(
    `TreeConfig numMinted=${tc.numMinted} / capacity=${tc.totalMintCapacity} isPublic=${tc.isPublic}`,
  );
  pass(
    `MINT_AUTHORITY matches tree ${creator === auth58 ? "creator" : "delegate"}`,
  );

  if (env.nft.collectionMint) {
    const colPk = env.nft.collectionMint;
    const colAcc = await nftConn.getAccountInfo(colPk);
    if (!colAcc) die(`NFT_COLLECTION_MINT ${colPk.toBase58()}: no account`);
    const colProgram = colAcc.owner.equals(TOKEN_2022_PROGRAM_ID)
      ? TOKEN_2022_PROGRAM_ID
      : TOKEN_PROGRAM_ID;
    const col = await getMint(nftConn, colPk, "confirmed", colProgram).catch((e: unknown) => {
      die(
        `NFT_COLLECTION_MINT ${colPk.toBase58()}: ${e instanceof Error ? e.message : String(e)}`,
      );
    });
    if (!col.isInitialized) die("NFT_COLLECTION_MINT not initialized");
    pass(`NFT_COLLECTION_MINT ${colPk.toBase58()}`);
  } else {
    console.log(
      "SKIP NFT_COLLECTION_MINT (unset — listCompressedBadgeAssetIdsForWallet will not filter by collection)",
    );
  }

  pass(`NFT_MINT_FEE_PAYER=${env.nft.mintFeePayer} PUBLIC_BASE_URL=${env.publicBaseUrl}`);

  console.log("\nSolscan (mainnet):");
  console.log(`  https://solscan.io/token/${mintPk.toBase58()}`);
  console.log(`  https://solscan.io/account/${treeAddr.toBase58()}`);
  console.log("\nUpdate server: copy verified values into /opt/printrn-api/.env (see deploy/.env.server-deploy template), then `systemctl restart printrn-api` (or your unit name).");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
