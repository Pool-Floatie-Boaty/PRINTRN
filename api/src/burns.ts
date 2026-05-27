import fs from "node:fs/promises";
import path from "node:path";

export interface BurnRecord {
  signature: string;
  wallet: string;
  amountUi: number;
  amountRaw: string;
  decimals: number;
  usdValue: number;
  printrnPriceUsd: number;
  ts: number;
}

const DATA_DIR = path.resolve(process.cwd(), "data");
const FILE = path.join(DATA_DIR, "burns.json");

let cache: BurnRecord[] | null = null;
let loadPromise: Promise<BurnRecord[]> | null = null;

async function load(): Promise<BurnRecord[]> {
  if (cache) return cache;
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    await fs.mkdir(DATA_DIR, { recursive: true });
    try {
      const raw = await fs.readFile(FILE, "utf8");
      cache = JSON.parse(raw) as BurnRecord[];
    } catch (err: any) {
      if (err?.code !== "ENOENT") throw err;
      cache = [];
      await fs.writeFile(FILE, "[]", "utf8");
    }
    return cache!;
  })();
  return loadPromise;
}

export async function listBurns(): Promise<BurnRecord[]> {
  return load();
}

export async function appendBurn(record: BurnRecord): Promise<void> {
  const list = await load();
  if (list.some((r) => r.signature === record.signature)) return;
  list.push(record);
  await fs.writeFile(FILE, JSON.stringify(list, null, 2), "utf8");
}

export async function totalBurnedUi(): Promise<number> {
  const list = await load();
  return list.reduce((sum, r) => sum + r.amountUi, 0);
}

export async function totalBurnedByWalletUi(wallet: string): Promise<number> {
  const list = await load();
  return list
    .filter((r) => r.wallet === wallet)
    .reduce((sum, r) => sum + r.amountUi, 0);
}
