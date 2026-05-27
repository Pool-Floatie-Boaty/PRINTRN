import bs58 from "bs58";
import {
  createNoopSigner,
  createSignerFromKeypair,
  keypairIdentity,
  none,
  publicKey,
  some,
  type PublicKey as UmiPublicKey,
  type TransactionSignature,
  type Umi,
} from "@metaplex-foundation/umi";
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { Connection, VersionedTransaction } from "@solana/web3.js";
import {
  MPL_BUBBLEGUM_PROGRAM_ID,
  TokenProgramVersion,
  TokenStandard,
  fetchTreeConfigFromSeeds,
  findLeafAssetIdPda,
  getAssetWithProof,
  getLeafSchemaSerializer,
  mintV1,
  mplBubblegum,
  parseLeafFromMintV1Transaction,
  parseLeafFromMintToCollectionV1Transaction,
  updateMetadata,
  type LeafSchema,
  type MetadataArgsArgs,
} from "@metaplex-foundation/mpl-bubblegum";
import { env, rpcUrl } from "./env.js";

export interface MintInput {
  ownerWallet: string;
  metadataUri?: string;
  imageUrl?: string;
  name: string;
  description: string;
  attributes: Array<{ trait_type: string; value: string }>;
  kind?: "badge" | "pfp";
}

export interface MintResult {
  assetId: string;
  signature: string;
  network: string;
}

export async function mintCompressedNft(input: MintInput): Promise<MintResult> {
  if (env.nft.mintFeePayer === "user") {
    throw new Error(
      "NFT_MINT_FEE_PAYER=user: use buildMintCompressedNftSerializedForUserFeePayer + client send + confirmUserPaidMintFromChain",
    );
  }
  if (env.nft.useOwnTree) {
    return mintCompressedNftToOwnTree(input);
  }
  if (!input.imageUrl) {
    throw new Error("Helius mint fallback requires imageUrl");
  }
  return mintCompressedNftViaHelius({ ...input, imageUrl: input.imageUrl });
}

export interface UpdateCompressedNftInput {
  assetId: string;
  ownerWallet: string;
  metadataUri: string;
}

export async function updateCompressedNft(
  input: UpdateCompressedNftInput,
): Promise<{ signature: string; network: string }> {
  const { umi, authority } = getUmi();
  const asset = await getAssetWithProof(umi as any, publicKey(input.assetId), {
    truncateCanopy: true,
  });

  if (asset.merkleTree !== treePublicKey()) {
    throw new Error(
      `Asset ${input.assetId} is in tree ${asset.merkleTree}, not configured NFT_MERKLE_TREE ${treePublicKey()}`,
    );
  }
  if (asset.leafOwner !== publicKey(input.ownerWallet)) {
    throw new Error("Connected wallet is not the cNFT owner");
  }

  const { signature } = await updateMetadata(umi, {
    authority,
    leafOwner: asset.leafOwner,
    leafDelegate: asset.leafDelegate,
    merkleTree: asset.merkleTree,
    root: asset.root,
    nonce: asset.nonce,
    index: asset.index,
    proof: asset.proof,
    currentMetadata: asset.metadata,
    updateArgs: {
      uri: some(input.metadataUri),
    },
  }).sendAndConfirm(umi, {
    confirm: { commitment: "confirmed" },
  });

  return { signature: bs58.encode(signature), network: env.nft.network };
}

export function treePublicKey(): UmiPublicKey {
  if (!env.nft.merkleTree) {
    throw new Error(
      "NFT_USE_OWN_TREE=true but NFT_MERKLE_TREE is empty. Run the devnet tree setup script first and set NFT_MERKLE_TREE.",
    );
  }
  return publicKey(env.nft.merkleTree.toBase58());
}

/**
 * Bubblegum tree cumulative mint count (compressed leaves). Returns 0 when
 * no merkle tree is configured (e.g. Helius-only mint path).
 */
export async function getBubblegumTreeNumMinted(): Promise<number> {
  if (!env.nft.merkleTree) return 0;
  const umi = createUmi(rpcUrl(env.nft.network)).use(mplBubblegum());
  const tree = publicKey(env.nft.merkleTree.toBase58());
  const tc = await fetchTreeConfigFromSeeds(umi, { merkleTree: tree });
  return Number(tc.numMinted);
}

function getUmi() {
  const umi = createUmi(rpcUrl(env.nft.network)).use(mplBubblegum());
  const authority = createSignerFromKeypair(umi, {
    publicKey: publicKey(env.nft.mintAuthority.publicKey.toBase58()),
    secretKey: env.nft.mintAuthority.secretKey,
  });
  umi.use(keypairIdentity(authority, true));
  return { umi, authority };
}

/**
 * mpl-bubblegum's parseLeafFromMintToCollectionV1Transaction only deserializes
 * innerInstructions[0] for the Bubblegum CPI group. Real mint txs often emit
 * other inner CPIs first (compression / noop), so we scan inners and fall back
 * to the stock parser.
 */
async function parseLeafFromBubblegumMintTx(
  umi: Umi,
  sigBytes: TransactionSignature,
  expectedMerkleTree: UmiPublicKey,
): Promise<LeafSchema> {
  const bubblegumProgramId = umi.programs.getPublicKey(
    "mplBubblegum",
    MPL_BUBBLEGUM_PROGRAM_ID,
  );
  const fetchTx = (commitment: "confirmed" | "finalized") =>
    umi.rpc.getTransaction(sigBytes, { commitment });

  let tx: Awaited<ReturnType<typeof fetchTx>> | null = null;
  for (let attempt = 0; attempt < 15; attempt++) {
    tx = await fetchTx("confirmed");
    if (!tx) tx = await fetchTx("finalized");
    if (tx) break;
    await new Promise((r) => setTimeout(r, 450));
  }
  if (!tx) {
    throw new Error(
      "Transaction not found yet (RPC returned null); wait a few seconds and retry confirm",
    );
  }
  if (tx.meta.err) {
    throw new Error(
      `On-chain transaction failed: ${JSON.stringify(tx.meta.err)}`,
    );
  }

  const bgId = String(bubblegumProgramId);
  const ixIndex = tx.message.instructions.findIndex(
    (ix) => String(tx.message.accounts[ix.programIndex]) === bgId,
  );
  if (ixIndex === -1) {
    throw new Error("Could not find mplBubblegum instruction in transaction");
  }

  const outerIx = tx.message.instructions[ixIndex];
  const merkleTreeAccountIndex = outerIx.accountIndexes[3];
  if (merkleTreeAccountIndex === undefined) {
    throw new Error("Bubblegum mint instruction missing merkle tree account");
  }
  const merkleTreePk = tx.message.accounts[merkleTreeAccountIndex];
  if (String(merkleTreePk) !== String(expectedMerkleTree)) {
    throw new Error(
      `Mint transaction uses merkle tree ${String(merkleTreePk)}; expected ${String(expectedMerkleTree)}`,
    );
  }

  const innerGroup = tx.meta.innerInstructions?.find((g) => g.index === ixIndex);
  if (!innerGroup?.instructions.length) {
    throw new Error("Could not find inner instructions for Bubblegum mint");
  }

  const serializer = getLeafSchemaSerializer();
  let lastDeserializeError = "inner CPI produced no valid leaf";

  for (const innerIx of innerGroup.instructions) {
    const data = innerIx.data;
    if (data.length < 9) {
      continue;
    }
    try {
      const [leaf] = serializer.deserialize(data.slice(8)) as [
        LeafSchema,
        number,
      ];
      return leaf;
    } catch (e) {
      lastDeserializeError = e instanceof Error ? e.message : String(e);
    }
  }

  try {
    return await parseLeafFromMintV1Transaction(umi, sigBytes);
  } catch {
    try {
      return await parseLeafFromMintToCollectionV1Transaction(umi, sigBytes);
    } catch {
      throw new Error(
        `Could not parse cNFT leaf from mint transaction (last error: ${lastDeserializeError})`,
      );
    }
  }
}

/**
 * Partially-signed versioned tx: tree authority has signed; fee payer (user) has not.
 * Caller must broadcast after the user signs as fee payer.
 */
export async function buildMintCompressedNftSerializedForUserFeePayer(
  input: MintInput & { feePayerWallet: string },
): Promise<Uint8Array> {
  if (!env.nft.useOwnTree) {
    throw new Error(
      "NFT_MINT_FEE_PAYER=user requires NFT_USE_OWN_TREE=true (Helius mint path unsupported)",
    );
  }
  if (!input.metadataUri) {
    throw new Error("Owned-tree cNFT mint requires metadataUri");
  }
  const { umi, authority } = getUmi();
  const tree = treePublicKey();
  const metadata = metadataArgs({
    name: input.name,
    uri: input.metadataUri,
    creators: [{ address: authority.publicKey, verified: false, share: 100 }],
  });
  const feePayer = createNoopSigner(publicKey(input.feePayerWallet));
  const tx = await mintV1(umi, {
    leafOwner: publicKey(input.ownerWallet),
    leafDelegate: publicKey(input.ownerWallet),
    merkleTree: tree,
    payer: feePayer,
    treeCreatorOrDelegate: authority,
    metadata,
  })
    .setFeePayer(feePayer)
    .buildWithLatestBlockhash(umi);
  return umi.transactions.serialize(tx);
}

export async function submitUserSignedMintTransaction(input: {
  serializedSignedTx: Uint8Array;
  expectedFeePayerWallet: string;
  expectedOwnerWallet: string;
}): Promise<MintResult> {
  const tx = VersionedTransaction.deserialize(input.serializedSignedTx);
  const requiredSigners = tx.message.staticAccountKeys
    .slice(0, tx.message.header.numRequiredSignatures)
    .map((pk) => pk.toBase58());
  const expectedFeePayer = input.expectedFeePayerWallet.trim();
  if (tx.message.staticAccountKeys[0]?.toBase58() !== expectedFeePayer) {
    throw new Error("Mint transaction fee payer does not match signer wallet");
  }
  const authority = env.nft.mintAuthority;
  const authorityPk = authority.publicKey.toBase58();
  if (!requiredSigners.includes(authorityPk)) {
    throw new Error("Mint transaction is missing mint authority signer");
  }
  const feePayerSig = tx.signatures[0];
  if (!feePayerSig || feePayerSig.every((b) => b === 0)) {
    throw new Error("Mint transaction is missing user wallet signature");
  }

  tx.sign([authority]);
  const conn = new Connection(rpcUrl(env.nft.network), "confirmed");
  const sim = await conn.simulateTransaction(tx, {
    commitment: "confirmed",
    sigVerify: false,
  });
  if (sim.value.err) {
    throw new Error(`Mint transaction simulation failed: ${JSON.stringify(sim.value.err)}`);
  }
  const signature = await conn.sendRawTransaction(tx.serialize(), {
    skipPreflight: false,
    maxRetries: 3,
  });
  await conn.confirmTransaction(signature, "confirmed");
  return confirmUserPaidMintFromChain(signature, input.expectedOwnerWallet);
}

/** After the user-paid mint tx lands, resolve asset id and validate owner. */
export async function confirmUserPaidMintFromChain(
  mintSignature: string,
  expectedOwnerWallet: string,
): Promise<MintResult> {
  const { umi } = getUmi();
  const sigBytes = bs58.decode(mintSignature.trim()) as TransactionSignature;
  const tree = treePublicKey();
  const leaf = await parseLeafFromBubblegumMintTx(umi, sigBytes, tree);
  const expectedOwner = publicKey(expectedOwnerWallet);
  if (String(leaf.owner) !== String(expectedOwner)) {
    throw new Error("Mint transaction owner does not match badge wallet");
  }
  const [assetId] = findLeafAssetIdPda(umi, {
    merkleTree: tree,
    leafIndex: leaf.nonce,
  });
  return {
    assetId: assetId.toString(),
    signature: mintSignature,
    network: env.nft.network,
  };
}

async function mintCompressedNftToOwnTree(input: MintInput): Promise<MintResult> {
  if (!input.metadataUri) {
    throw new Error("Owned-tree cNFT mint requires metadataUri");
  }
  const { umi, authority } = getUmi();
  const tree = treePublicKey();
  const metadata = metadataArgs({
    name: input.name,
    uri: input.metadataUri,
    creators: [{ address: authority.publicKey, verified: false, share: 100 }],
  });

  const { signature } = await mintV1(umi, {
    leafOwner: publicKey(input.ownerWallet),
    leafDelegate: publicKey(input.ownerWallet),
    merkleTree: tree,
    payer: authority,
    treeCreatorOrDelegate: authority,
    metadata,
  }).sendAndConfirm(umi, {
    confirm: { commitment: "confirmed" },
  });

  const leaf = await parseLeafFromBubblegumMintTx(umi, signature, tree);
  const [assetId] = findLeafAssetIdPda(umi, {
    merkleTree: tree,
    leafIndex: leaf.nonce,
  });

  return {
    assetId,
    signature: bs58.encode(signature),
    network: env.nft.network,
  };
}

function metadataArgs(input: {
  name: string;
  uri: string;
  creators: MetadataArgsArgs["creators"];
}): MetadataArgsArgs {
  return {
    name: input.name.slice(0, 32),
    symbol: env.nft.badgeSymbol.slice(0, 10),
    uri: input.uri,
    sellerFeeBasisPoints: 0,
    primarySaleHappened: false,
    isMutable: true,
    editionNonce: none(),
    tokenStandard: some(TokenStandard.NonFungible),
    collection: none(),
    uses: none(),
    tokenProgramVersion: TokenProgramVersion.Original,
    creators: input.creators,
  };
}

async function mintCompressedNftViaHelius(
  input: MintInput & { imageUrl: string },
): Promise<MintResult> {
  const url =
    env.nft.network === "mainnet-beta"
      ? `https://mainnet.helius-rpc.com/?api-key=${env.helius.apiKey}`
      : `https://devnet.helius-rpc.com/?api-key=${env.helius.apiKey}`;

  const body = {
    jsonrpc: "2.0",
    id: "printrn-mint",
    method: "mintCompressedNft",
    params: {
      name: input.name.slice(0, 32),
      symbol: env.nft.badgeSymbol.slice(0, 10),
      owner: input.ownerWallet,
      description: input.description.slice(0, 200),
      attributes: input.attributes,
      imageUrl: input.imageUrl,
      externalUrl: env.nft.metadataExternalUrl,
      sellerFeeBasisPoints: 0,
      creators: [
        {
          address: env.nft.mintAuthority.publicKey.toBase58(),
          share: 100,
          verified: false,
        },
      ],
    },
  };

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(
      `Helius mint ${res.status}: ${text.slice(0, 500) || res.statusText}`,
    );
  }

  const payload = (await res.json()) as HeliusMintResponse;
  if (payload.error) {
    throw new Error(
      `Helius mint error: ${payload.error.message ?? JSON.stringify(payload.error)}`,
    );
  }
  if (!payload.result?.assetId || !payload.result?.signature) {
    throw new Error("Helius mint returned no assetId/signature");
  }

  return {
    assetId: payload.result.assetId,
    signature: payload.result.signature,
    network: env.nft.network,
  };
}

interface HeliusMintResponse {
  result?: { assetId?: string; signature?: string };
  error?: { code?: number; message?: string };
}
