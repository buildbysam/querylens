import { database } from "@/shared/db/client.js";
import { databases, snapshots } from "@/shared/db/schema.js";
import { and, desc, eq } from "drizzle-orm";

// database scoping on read
// The collector only stores rows for the registered database, but snapshots collected before
// that filter existed hold every database on the server. Reading through scopeRows keeps those
// older snapshots limited to the selected database as well.

export interface DatabaseScope {
  /** The PostgreSQL database name the registration connects to. */
  databaseName: string;
  /** Its oid, which pg_stat_statements uses instead of a name; null until it is known. */
  databaseOid: number | null;
}

type Row = Record<string, unknown>;

/** The name and oid of a registered database, or null when it does not exist. */
export async function resolveScope(databaseId: string): Promise<DatabaseScope | null> {
  const [registered] = await database.db
    .select({ databaseName: databases.databaseName })
    .from(databases)
    .where(eq(databases.id, databaseId))
    .limit(1);
  if (!registered) return null;

  // pg_stat_database rows carry both datid and datname, so the latest one gives the oid
  const [latest] = await database.db
    .select({ payload: snapshots.payload })
    .from(snapshots)
    .where(and(eq(snapshots.databaseId, databaseId), eq(snapshots.viewName, "pg_stat_database")))
    .orderBy(desc(snapshots.capturedAt))
    .limit(1);
  const row = ((latest?.payload as Row[] | undefined) ?? []).find((r) => r.datname === registered.databaseName);
  const oid = Number(row?.datid);
  return { databaseName: registered.databaseName, databaseOid: Number.isFinite(oid) && row ? oid : null };
}

/** Rows of one view that belong to the scoped database. */
export function scopeRows(viewName: string, rows: Row[], scope: DatabaseScope): Row[] {
  switch (viewName) {
    case "pg_stat_database":
    case "pg_stat_activity":
      // server background processes have no datname and are dropped too
      return rows.filter((r) => r.datname === scope.databaseName);
    case "pg_stat_statements":
      return scope.databaseOid === null ? rows : rows.filter((r) => Number(r.dbid) === scope.databaseOid);
    default:
      return rows;
  }
}
