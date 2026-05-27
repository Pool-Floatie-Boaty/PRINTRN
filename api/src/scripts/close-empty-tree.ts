import bs58 from "bs58";
import {
  createSignerFromKeypair,
  keypairIdentity,
  publicKey,
} from "@metaplex-foundation/umi";
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { mplBubblegum } from "@metaplex-foundation/mpl-bubblegum";
import { closeEmptyTree } from "@metaplex-foundation/spl-account-compression";
import { env, rpcUrl } from "../env.js";

/**
 * Reclaim rent from an **empty** Bubblegum / SPL concurrent Merkle tree on devnet (or any cluster).
 *
 * **Only works if zero cNFTs were ever minted into this tree.** If any leaf exists,
 * the program rejects the close (your test mints count — those trees cannot be reclaimed this way).
 *
 * Usage:
 *   npm run close-empty-tree -- <MERKLE_TREE_PUBKEY>
 * If you omit the arg, uses `NFT_MERKLE_TREE` from `.env` (useful when rotating trees).
 *
 * Optional: `CLOSE_TREE_RENT_RECIPIENT=<pubkey>` — defaults to the mint authority wallet.
 *
 * Reclaims lamports from the **large** Merkle account. A small Bubblegum `TreeConfig` PDA (~96 bytes)
 * may remain; that rent is tiny compared to the tree body.
 */
const argTree = process.argv[2]?.trim();
const envTree = env.nft.merkleTree?.toBase58();
const treeAddr = argTree || envTree;
if (!treeAddr) {
  console.error(
    "Pass the tree pubkey:  npm run close-empty-tree -- <MERKLE_TREE_PUBKEY>\n" +
      "Or set NFT_MERKLE_TREE in api/.env (must be non-empty).",
  );
  process.exit(1);
}

const umi = createUmi(rpcUrl(env.nft.network)).use(mplBubblegum());
const authority = createSignerFromKeypair(umi, {
  publicKey: publicKey(env.nft.mintAuthority.publicKey.toBase58()),
  secretKey: env.nft.mintAuthority.secretKey,
});
umi.use(keypairIdentity(authority, true));

const merkleTree = publicKey(treeAddr);
const recipient = process.env.CLOSE_TREE_RENT_RECIPIENT?.trim()
  ? publicKey(process.env.CLOSE_TREE_RENT_RECIPIENT.trim())
  : authority.publicKey;

console.log(`Network: ${env.nft.network}`);
console.log(`Closing empty Merkle tree: ${merkleTree}`);
console.log(`Rent recipient: ${recipient}`);
console.log("(Fails if any compressed NFT was minted into this tree.)\n");

const builder = closeEmptyTree(umi, {
  merkleTree,
  authority,
  recipient,
});

const { signature } = await builder.sendAndConfirm(umi, {
  confirm: { commitment: "confirmed" },
});

console.log("Closed. Signature:", bs58.encode(signature));
console.log(
  "Remove or replace NFT_MERKLE_TREE in .env if this address was your active tree.",
);
