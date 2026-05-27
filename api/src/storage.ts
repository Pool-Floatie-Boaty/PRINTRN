import fs from "node:fs/promises";
import path from "node:path";
import bs58 from "bs58";
import { env } from "./env.js";

export interface StorageUploadInput {
  data: Buffer;
  mime: string;
  fileName: string;
}

export interface StorageUploadResult {
  url: string;
  storage: "local" | "arweave" | "pinata";
  bytes: number;
  txId?: string;
  ipfsHash?: string;
  /** Pinata file UUID (only set when storage='pinata'). Needed to delete. */
  pinataFileId?: string;
}

export interface StorageDeleteInput {
  /** For 'pinata' storage: pass the Pinata file UUID. */
  pinataFileId?: string;
  /** For 'local' storage: pass the original file name. */
  fileName?: string;
  /** Public network the file lives on (defaults to 'public' for pinata). */
  network?: "public" | "private";
}

export interface StorageProvider {
  upload(input: StorageUploadInput): Promise<StorageUploadResult>;
  /**
   * Unpin / delete a previously-uploaded file. Throws for arweave (permanent).
   */
  delete?(input: StorageDeleteInput): Promise<void>;
}

class LocalStorageProvider implements StorageProvider {
  constructor(private readonly mintsDir: string, private readonly publicBaseUrl: string) {}

  async upload(input: StorageUploadInput): Promise<StorageUploadResult> {
    await fs.mkdir(this.mintsDir, { recursive: true });
    const filePath = path.join(this.mintsDir, input.fileName);
    await fs.writeFile(filePath, input.data);
    return {
      url: `${this.publicBaseUrl.replace(/\/$/, "")}/mints/${input.fileName}`,
      storage: "local",
      bytes: input.data.length,
    };
  }

  async delete(input: StorageDeleteInput): Promise<void> {
    if (!input.fileName) {
      throw new Error("LocalStorageProvider.delete requires fileName");
    }
    await fs.unlink(path.join(this.mintsDir, input.fileName)).catch(() => {});
  }
}

class IrysStorageProvider implements StorageProvider {
  private uploaderPromise: Promise<IrysUploader> | null = null;

  constructor(
    private readonly opts: {
      network: "mainnet" | "devnet";
      node: string;
      rpc: string;
      secretKeyBase58: string;
      gateway: string;
    },
  ) {}

  async upload(input: StorageUploadInput): Promise<StorageUploadResult> {
    const uploader = await this.getUploader();
    const receipt = await uploader.upload(input.data, {
      tags: [{ name: "Content-Type", value: input.mime || "image/png" }],
    });
    return {
      url: `${this.opts.gateway.replace(/\/$/, "")}/${receipt.id}`,
      storage: "arweave",
      bytes: input.data.length,
      txId: receipt.id,
    };
  }

  private async getUploader(): Promise<IrysUploader> {
    if (!this.uploaderPromise) {
      this.uploaderPromise = buildIrysUploader(this.opts);
    }
    return this.uploaderPromise;
  }

  async delete(): Promise<void> {
    throw new Error(
      "Arweave/Irys uploads are permanent and cannot be deleted.",
    );
  }
}

interface IrysUploader {
  upload(
    data: Buffer,
    options: { tags?: Array<{ name: string; value: string }> },
  ): Promise<{ id: string }>;
}

async function buildIrysUploader(opts: {
  network: "mainnet" | "devnet";
  node: string;
  rpc: string;
  secretKeyBase58: string;
}): Promise<IrysUploader> {
  const { Uploader } = await import("@irys/upload");
  const { Solana } = await import("@irys/upload-solana");

  const builder = Uploader(Solana)
    .withWallet(opts.secretKeyBase58)
    .withRpc(opts.rpc);

  if (opts.network === "devnet") {
    builder.devnet();
  }

  return (await builder.build()) as unknown as IrysUploader;
}

class PinataStorageProvider implements StorageProvider {
  constructor(
    private readonly opts: {
      jwt: string;
      uploadBase: string;
      gateway: string;
      groupId: string;
      network: "public" | "private";
    },
  ) {
    if (!opts.jwt) {
      throw new Error(
        "STORAGE_PROVIDER=pinata but PINATA_JWT is empty. Set it in .env.",
      );
    }
    if (!opts.groupId) {
      throw new Error(
        "STORAGE_PROVIDER=pinata but PINATA_GROUP_ID is empty. " +
          "Set it in .env so every NFT image lands in the correct group.",
      );
    }
  }

  async upload(input: StorageUploadInput): Promise<StorageUploadResult> {
    const form = new FormData();
    const ab = input.data.buffer.slice(
      input.data.byteOffset,
      input.data.byteOffset + input.data.byteLength,
    ) as ArrayBuffer;
    const blob = new Blob([ab], {
      type: input.mime || "application/octet-stream",
    });
    form.append("file", blob, input.fileName);
    form.append("name", input.fileName);
    form.append("network", this.opts.network);
    form.append("group_id", this.opts.groupId);

    const resp = await fetch(`${this.opts.uploadBase}/v3/files`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.opts.jwt}` },
      body: form,
    });
    if (!resp.ok) {
      const text = await resp.text();
      throw new Error(`Pinata upload failed (${resp.status}): ${text}`);
    }
    const json = (await resp.json()) as {
      data?: {
        id: string;
        cid: string;
        group_id?: string | null;
        size?: number;
      };
    };
    const cid = json.data?.cid;
    const returnedGroup = json.data?.group_id ?? null;
    if (!cid) {
      throw new Error(
        `Pinata upload returned no CID: ${JSON.stringify(json)}`,
      );
    }
    if (returnedGroup !== this.opts.groupId) {
      throw new Error(
        `Pinata upload landed outside the configured group ` +
          `(expected ${this.opts.groupId}, got ${returnedGroup}). ` +
          `Refusing to mint to avoid orphaned NFT images.`,
      );
    }
    return {
      url: `${this.opts.gateway}/ipfs/${cid}`,
      storage: "pinata",
      bytes: input.data.length,
      ipfsHash: cid,
      pinataFileId: json.data?.id,
    };
  }

  async delete(input: StorageDeleteInput): Promise<void> {
    if (!input.pinataFileId) {
      throw new Error("PinataStorageProvider.delete requires pinataFileId");
    }
    const network = input.network ?? this.opts.network;
    const resp = await fetch(
      `https://api.pinata.cloud/v3/files/${network}/${input.pinataFileId}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${this.opts.jwt}` },
      },
    );
    if (!resp.ok && resp.status !== 404) {
      const text = await resp.text();
      throw new Error(
        `Pinata delete failed (${resp.status}): ${text}`,
      );
    }
  }
}

let cached: StorageProvider | null = null;

export function getStorageProvider(): StorageProvider {
  if (cached) return cached;
  if (env.storage.provider === "arweave") {
    const secretBase58 = bs58.encode(env.nft.mintAuthority.secretKey);
    const network: "mainnet" | "devnet" =
      env.storage.irysNetwork === "devnet" ? "devnet" : "mainnet";
    cached = new IrysStorageProvider({
      network,
      node: env.storage.irysNode,
      rpc: env.storage.irysRpc,
      secretKeyBase58: secretBase58,
      gateway: env.storage.gateway,
    });
  } else if (env.storage.provider === "pinata") {
    const network: "public" | "private" =
      env.storage.pinataNetwork === "private" ? "private" : "public";
    cached = new PinataStorageProvider({
      jwt: env.storage.pinataJwt,
      uploadBase: env.storage.pinataUploadBase,
      gateway: env.storage.pinataGateway,
      groupId: env.storage.pinataGroupId,
      network,
    });
  } else {
    const mintsDir = path.resolve(process.cwd(), env.mintsDir);
    cached = new LocalStorageProvider(mintsDir, env.publicBaseUrl);
  }
  return cached;
}
