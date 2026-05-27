import { env } from "./env.js";
import { getStorageProvider, type StorageUploadResult } from "./storage.js";

export interface NftMetadataInput {
  id: string;
  kind: "badge" | "pfp";
  name: string;
  description: string;
  imageUrl: string;
  attributes: Array<{ trait_type: string; value: string }>;
  /** Defaults to env NFT badge symbol. */
  symbol?: string;
  /** Defaults to env NFT metadata external URL. */
  externalUrl?: string;
}

export async function uploadNftMetadata(
  input: NftMetadataInput,
): Promise<StorageUploadResult> {
  const symbol = input.symbol ?? env.nft.badgeSymbol;
  const externalUrl = input.externalUrl ?? env.nft.metadataExternalUrl;
  const metadata = {
    name: input.name,
    symbol,
    description: input.description,
    image: input.imageUrl,
    external_url: externalUrl,
    attributes: input.attributes,
    seller_fee_basis_points: 0,
    properties: {
      category: "image",
      files: [{ uri: input.imageUrl, type: "image/png" }],
    },
  };

  return getStorageProvider().upload({
    data: Buffer.from(JSON.stringify(metadata, null, 2), "utf8"),
    mime: "application/json",
    fileName: `${input.id}-${input.kind}.json`,
  });
}
