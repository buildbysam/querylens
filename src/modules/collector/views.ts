// configured system views

export interface CollectedView {
  /** Stored as snapshots.view_name. */
  name: string;
  /** Plain-language name shown in the interface. */
  label: string;
  /** What the view reports. */
  description: string;
  sql: string;
  /** Returns true when the view can be read on this database; otherwise it is omitted. */
  availabilityCheck?: string;
}

// upper bound on rows stored per view per cycle, so one busy database can't bloat storage
export const MAX_ROWS_PER_VIEW = 1000;

/**
 * Every query is limited to the database QueryLens connected to (current_database()), so a
 * snapshot never contains another database on the same server. pg_stat_user_tables and
 * pg_stat_user_indexes only ever describe the current database; the other three views are
 * server-wide and need the filter. All of them are plain SELECTs on a read-only connection.
 */
export const COLLECTED_VIEWS: CollectedView[] = [
  {
    name: "pg_stat_database",
    label: "Overview",
    description: "Transactions, cache use and rows read and written for this database",
    sql: `SELECT * FROM pg_stat_database WHERE datname = current_database() LIMIT ${MAX_ROWS_PER_VIEW}`,
  },
  {
    name: "pg_stat_activity",
    label: "Connections",
    description: "Sessions connected to this database and what they are running",
    // QueryLens's own session is left out
    sql: `SELECT * FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() LIMIT ${MAX_ROWS_PER_VIEW}`,
  },
  {
    name: "pg_stat_user_tables",
    label: "Tables",
    description: "Size, reads, writes and cleanup of each table",
    sql: `SELECT * FROM pg_stat_user_tables LIMIT ${MAX_ROWS_PER_VIEW}`,
  },
  {
    name: "pg_stat_user_indexes",
    label: "Indexes",
    description: "How often each index is used",
    sql: `SELECT * FROM pg_stat_user_indexes LIMIT ${MAX_ROWS_PER_VIEW}`,
  },
  {
    name: "pg_stat_statements",
    label: "Queries",
    description: "How often each query runs and how long it takes",
    // ordered by calls (a column every version has) so the row limit keeps the busiest queries
    sql: `SELECT * FROM pg_stat_statements WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database()) ORDER BY calls DESC LIMIT ${MAX_ROWS_PER_VIEW}`,
    availabilityCheck: "SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_stat_statements') AS available",
  },
];

export const VIEW_NAMES = COLLECTED_VIEWS.map((v) => v.name);
