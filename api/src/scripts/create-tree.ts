import bs58 from "bs58";
import {
  createSignerFromKeypair,
  generateSigner,
  keypairIdentity,
  publicKey,
} from "@metaplex-foundation/umi";
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { createTree, mplBubblegum } from "@metaplex-foundation/mpl-bubblegum";
import { getMerkleTreeSize } from "@metaplex-foundation/spl-account-compression";
import { env, rpcUrl } from "../env.js";

/**
 * Bubblegum concurrent Merkle tree rent is almost entirely:
 *   maxDepth × maxBufferSize (change-log bodies)  +  canopy (cached proof nodes).
 *
 * Default profile targets **~5k badges** (2^13 = 8,192 leaves max).
 * `maxBufferSize` is **not a free knob**: Bubblegum only allows certain depth/buffer
 * pairs (e.g. depth 10–13 requires buffer **32**, not 16). See SPL
 * `ValidDepthSizePair` / Metaplex docs.
 *
 * **You cannot “upgrade” rent / capacity on an existing tree** — the account
 * size is fixed at creation. Later, you can deploy a **new** tree (pay rent
 * again), put its pubkey in `NFT_MERKLE_TREE`, and mint **new** badges there;
 * badges already minted **stay on the old tree** forever unless you build a
 * separate migration (not part of this script).
 *
 * Env (new deploys only):
 *   NFT_TREE_MAX_DEPTH         — max leaves = 2^depth (13 → 8,192).
 *   NFT_TREE_MAX_BUFFER_SIZE   — must match an allowed pair for that depth (default 32 for depth 13).
 *   NFT_TREE_CANOPY_DEPTH      — lower = less rent, heavier proofs (test mint/update on devnet).
 */
const maxDepth = Number(process.env.NFT_TREE_MAX_DEPTH ?? 13);
const maxBufferSize = Number(process.env.NFT_TREE_MAX_BUFFER_SIZE ?? 32);
const canopyDepth = Number(process.env.NFT_TREE_CANOPY_DEPTH ?? 7);

const umi = createUmi(rpcUrl(env.nft.network)).use(mplBubblegum());
const authority = createSignerFromKeypair(umi, {
  publicKey: publicKey(env.nft.mintAuthority.publicKey.toBase58()),
  secretKey: env.nft.mintAuthority.secretKey,
});
umi.use(keypairIdentity(authority, true));

const space = getMerkleTreeSize(maxDepth, maxBufferSize, canopyDepth);
const rent = await umi.rpc.getRent(space);
const rentLamports = rent.basisPoints;
const rentSol = Number(rentLamports) / 1e9;
const maxLeaves = 2 ** maxDepth;
console.log(
  `Tree params: maxDepth=${maxDepth} maxBufferSize=${maxBufferSize} canopyDepth=${canopyDepth} (max ${maxLeaves} cNFTs in this tree)`,
);
console.log(
  `Merkle account size ${space} bytes (~${(space / 1024).toFixed(1)} KiB); rent exemption ≈ ${rentLamports} lamports (~${rentSol.toFixed(4)} SOL) for the tree account only`,
);
console.log(
  "(Bubblegum also charges a small separate deposit for TreeConfig — see the tx balance delta on explorer.)",
);

const merkleTree = generateSigner(umi);
const builder = await createTree(umi, {
  merkleTree,
  treeCreator: authority,
  payer: authority,
  maxDepth,
  maxBufferSize,
  canopyDepth,
  public: false,
});

const { signature } = await builder.sendAndConfirm(umi, {
  confirm: { commitment: "confirmed" },
});

console.log("Created PRINTRN cNFT Merkle tree");
console.log(`Network: ${env.nft.network}`);
console.log(`Merkle tree: ${merkleTree.publicKey}`);
console.log(`Signature: ${bs58.encode(signature)}`);
console.log("");
console.log("Add this to your .env:");
console.log(`NFT_MERKLE_TREE="${merkleTree.publicKey}"`);
