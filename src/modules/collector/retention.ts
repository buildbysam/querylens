import { config } from "@/config.js";
import { database } from "@/shared/db/client.js";
import { snapshots } from "@/shared/db/schema.js";
import { recordEvent } from "@/shared/lib/internal-events.js";
import { logger } from "@/shared/middleware/logger.js";
import { lt } from "drizzle-orm";

// snapshot retention (SNAPSHOT_RETENTION_DAYS)
// Deletes old rows from QueryLens's own snapshots table. Monitored databases are never written to.

const DAY_MS = 24 * 60 * 60 * 1000;
// at most once an hour: the cut-off moves slowly, so running every cycle would only add load
const PRUNE_EVERY_MS = 60 * 60 * 1000;

export const retentionDays = Number(config.getOrThrow("SNAPSHOT_RETENTION_DAYS"));

let lastPrunedAt = 0;

/** Deletes snapshots older than the retention period. Returns the number of rows deleted. */
export async function pruneSnapshots(days: number, now = Date.now()): Promise<number> {
  const cutoff = new Date(now - days * DAY_MS);
  // rowCount rather than RETURNING: a first prune can remove months of rows
  const result = await database.db.delete(snapshots).where(lt(snapshots.capturedAt, cutoff));
  return (result as { rowCount?: number | null }).rowCount ?? 0;
}

/** Runs the hourly prune when retention is enabled. Never throws: a failed prune must not fail collection. */
export async function pruneIfDue(now = Date.now()): Promise<void> {
  if (retentionDays === 0 || now - lastPrunedAt < PRUNE_EVERY_MS) return;
  lastPrunedAt = now;
  try {
    const count = await pruneSnapshots(retentionDays, now);
    if (count > 0) {
      logger.log(`Deleted ${count} snapshot(s) older than ${retentionDays} day(s)`, "collector");
    }
  } catch (error) {
    logger.warn(`Snapshot retention cleanup failed: ${(error as Error).message}`, "collector");
    recordEvent({
      service: "collector",
      event: "Snapshot cleanup failed",
      severity: "warning",
      detail: (error as Error).message,
    });
  }
}
