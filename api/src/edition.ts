import { countMintedGlobal, maxMintNumberMinted } from "./db.js";
import { getBubblegumTreeNumMinted } from "./mint.js";

export interface GlobalMintWatermark {
  /** max(DB minted count, max mint_number among minted rows, Bubblegum tree numMinted) */
  watermark: number;
  dbMintedCount: number;
  dbMaxMintNumber: number;
  treeNumMinted: number;
}

/**
 * Next global badge edition # (1-based) after all completed mints.
 * Aligns DB bookkeeping with Bubblegum `numMinted` so previews and new
 * sessions cannot reuse an edition already consumed on-chain.
 */
export async function nextGlobalMintNumber(): Promise<number> {
  const { watermark } = await globalMintWatermark();
  return watermark + 1;
}

export async function globalMintWatermark(): Promise<GlobalMintWatermark> {
  const dbMintedCount = countMintedGlobal();
  const dbMaxMintNumber = maxMintNumberMinted();
  let treeNumMinted = 0;
  try {
    treeNumMinted = await getBubblegumTreeNumMinted();
  } catch {
    treeNumMinted = 0;
  }
  const watermark = Math.max(dbMintedCount, dbMaxMintNumber, treeNumMinted);
  return { watermark, dbMintedCount, dbMaxMintNumber, treeNumMinted };
}
