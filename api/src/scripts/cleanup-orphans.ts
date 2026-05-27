import { findOrphans, recordError } from "../db.js";
import { getStorageProvider } from "../storage.js";

async function main() {
  const olderThanMs = Number(process.env.OLDER_THAN_MS ?? 24 * 60 * 60 * 1000);
  const dryRun = process.argv.includes("--dry-run");

  const orphans = findOrphans(olderThanMs);
  console.log(
    `[cleanup] found ${orphans.length} orphan(s) older than ${olderThanMs}ms ` +
      `(status in pinned, mint_failed_pinned, with pinata_file_id set)`,
  );
  if (orphans.length === 0) return;

  if (dryRun) {
    for (const o of orphans) {
      console.log(
        `[cleanup] DRY-RUN would unpin id=${o.id} cid=${o.cid} ` +
          `file=${o.pinata_file_id} status=${o.status}`,
      );
    }
    return;
  }

  const storage = getStorageProvider();
  if (!storage.delete) {
    throw new Error(
      "Current storage backend has no delete capability. " +
        "Are you running this with STORAGE_PROVIDER=pinata or local?",
    );
  }

  for (const o of orphans) {
    try {
      await storage.delete({
        pinataFileId: o.pinata_file_id ?? undefined,
        fileName: o.file_name,
      });
      recordError({
        id: o.id,
        status: "failed",
        error: "unpinned by cleanup-orphans",
      });
      console.log(
        `[cleanup] unpinned id=${o.id} cid=${o.cid} file=${o.pinata_file_id}`,
      );
    } catch (err) {
      console.error(
        `[cleanup] FAILED to unpin id=${o.id}:`,
        err instanceof Error ? err.message : err,
      );
    }
  }
}

main().catch((err) => {
  console.error("[cleanup] fatal:", err);
  process.exit(1);
});
