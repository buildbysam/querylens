import { COLLECTED_VIEWS, VIEW_NAMES } from "@/modules/collector/views.js";
import { database } from "@/shared/db/client.js";
import { databases, snapshots } from "@/shared/db/schema.js";
import { resolveScope, scopeRows, type DatabaseScope } from "@/modules/snapshots/scope.js";
import { and, asc, desc, eq, gte, inArray } from "drizzle-orm";

// read-only access to stored collections
// Nothing here writes.

export interface ViewInfo {
  name: string;
  label: string;
  description: string;
  /** True when at least one snapshot of this view exists for the database. */
  available: boolean;
}

export interface SnapshotRecord {
  id: string;
  viewName: string;
  capturedAt: Date;
  rowCount: number;
  payload: Record<string, unknown>[];
}

const snapshotColumns = {
  id: snapshots.id,
  viewName: snapshots.viewName,
  capturedAt: snapshots.capturedAt,
  rowCount: snapshots.rowCount,
  payload: snapshots.payload,
};

export async function databaseExists(databaseId: string) {
  const [row] = await database.db
    .select({ id: databases.id })
    .from(databases)
    .where(eq(databases.id, databaseId))
    .limit(1);
  return !!row;
}

/** Configured views, flagged by whether this database has any snapshot of them. */
export async function listViews(databaseId?: string): Promise<ViewInfo[]> {
  const present = new Set<string>();
  if (databaseId) {
    const rows = await database.db
      .selectDistinct({ viewName: snapshots.viewName })
      .from(snapshots)
      .where(eq(snapshots.databaseId, databaseId));
    rows.forEach((r) => present.add(r.viewName));
  }
  return COLLECTED_VIEWS.map((v) => ({
    name: v.name,
    label: v.label,
    description: v.description,
    available: databaseId ? present.has(v.name) : true,
  }));
}

/** Limits a snapshot's rows to the scoped database and corrects its row count. */
function scoped(record: SnapshotRecord, scope: DatabaseScope | null): SnapshotRecord {
  if (!scope) return record;
  const payload = scopeRows(record.viewName, record.payload, scope);
  return payload.length === record.payload.length ? record : { ...record, payload, rowCount: payload.length };
}

/** Most recent snapshot per view (optionally a single view) for a database. */
export async function latestSnapshots(databaseId: string, viewName?: string): Promise<SnapshotRecord[]> {
  const [rows, scope] = await Promise.all([
    database.db
      .selectDistinctOn([snapshots.viewName], snapshotColumns)
      .from(snapshots)
      .where(
        and(
          eq(snapshots.databaseId, databaseId),
          viewName ? eq(snapshots.viewName, viewName) : inArray(snapshots.viewName, VIEW_NAMES)
        )
      )
      .orderBy(snapshots.viewName, desc(snapshots.capturedAt)),
    resolveScope(databaseId),
  ]);
  const order = new Map(VIEW_NAMES.map((name, i) => [name, i]));
  return (rows as SnapshotRecord[])
    .map((r) => scoped(r, scope))
    .sort((a, b) => (order.get(a.viewName) ?? 99) - (order.get(b.viewName) ?? 99));
}

/** Recent snapshots of one view, newest first. */
export async function recentSnapshots(databaseId: string, viewName: string, limit: number): Promise<SnapshotRecord[]> {
  const [rows, scope] = await Promise.all([
    database.db
      .select(snapshotColumns)
      .from(snapshots)
      .where(and(eq(snapshots.databaseId, databaseId), eq(snapshots.viewName, viewName)))
      .orderBy(desc(snapshots.capturedAt))
      .limit(limit),
    resolveScope(databaseId),
  ]);
  return (rows as SnapshotRecord[]).map((r) => scoped(r, scope));
}

/**
 * Snapshots of one view captured since `since`, oldest first, thinned to at most `maxPoints`
 * evenly spaced captures so a long range never reads every payload. The newest capture is
 * always included.
 */
export async function snapshotHistory(
  databaseId: string,
  viewName: string,
  since: Date,
  maxPoints: number
): Promise<SnapshotRecord[]> {
  const where = and(
    eq(snapshots.databaseId, databaseId),
    eq(snapshots.viewName, viewName),
    gte(snapshots.capturedAt, since)
  );
  // ids and times first (cheap), then payloads only for the chosen captures
  const index = await database.db
    .select({ id: snapshots.id })
    .from(snapshots)
    .where(where)
    .orderBy(asc(snapshots.capturedAt));
  if (index.length === 0) return [];
  const step = Math.max(1, Math.ceil(index.length / maxPoints));
  const chosen = index.filter((_, i) => i % step === 0 || i === index.length - 1).map((r) => r.id);
  const [rows, scope] = await Promise.all([
    database.db
      .select(snapshotColumns)
      .from(snapshots)
      .where(inArray(snapshots.id, chosen))
      .orderBy(asc(snapshots.capturedAt)),
    resolveScope(databaseId),
  ]);
  return (rows as SnapshotRecord[]).map((r) => scoped(r, scope));
}
