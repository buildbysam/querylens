import { COLLECTED_VIEWS } from "@/modules/collector/views.js";
import { latestSnapshots, listViews, snapshotHistory, type SnapshotRecord } from "@/modules/snapshots/service.js";

// dashboard summaries
// Turns stored snapshots into headline figures, chart series and short tables for one section.
// Read-only, like the snapshot service it reads through. Counters in the statistics views grow
// from the last statistics reset, so rates are differences between captures; a reset or a server
// restart makes a difference negative, and that interval is left as a gap instead of a spike.

const BUILT_IN = ["overview", "connections", "tables", "indexes", "queries"] as const;
type BuiltInSection = (typeof BUILT_IN)[number];

/** The view each built-in section is computed from. */
const SECTION_VIEW: Record<BuiltInSection, string> = {
  overview: "pg_stat_database",
  connections: "pg_stat_activity",
  tables: "pg_stat_user_tables",
  indexes: "pg_stat_user_indexes",
  queries: "pg_stat_statements",
};

export interface SectionInfo {
  value: string;
  label: string;
  description: string;
  /** The PostgreSQL view the section is built from (used by "All columns"). */
  view: string;
  /** False for views added to COLLECTED_VIEWS without a summary: they show their columns only. */
  builtIn: boolean;
}

/**
 * Dashboard tabs: the five built-in sections, then one tab per other collected view, so a view
 * added to COLLECTED_VIEWS is still shown (as its "All columns" table) without dashboard code.
 */
export const DASHBOARD_SECTIONS: SectionInfo[] = [
  ...BUILT_IN.flatMap((value) => {
    const view = COLLECTED_VIEWS.find((v) => v.name === SECTION_VIEW[value]);
    return view ? [{ value, label: view.label, description: view.description, view: view.name, builtIn: true }] : [];
  }),
  ...COLLECTED_VIEWS.filter((v) => !Object.values(SECTION_VIEW).includes(v.name)).map((v) => ({
    value: v.name,
    label: v.label,
    description: v.description,
    view: v.name,
    builtIn: false,
  })),
];

export const SECTIONS = DASHBOARD_SECTIONS.map((s) => s.value) as [string, ...string[]];
export type Section = string;

export const RANGES = { "1h": 1, "6h": 6, "24h": 24 } as const;
export type Range = keyof typeof RANGES;

/** Old links used ?view=<pg view>; map them onto sections. */
export function sectionForView(view: string | undefined): Section | undefined {
  return DASHBOARD_SECTIONS.find((s) => s.view === view)?.value;
}

// enough points for a smooth line at dashboard widths without reading every capture
const MAX_POINTS = 120;
const TOP = 10;

export type Unit = "count" | "percent" | "ms" | "seconds" | "bytes" | "perMinute" | "timestamp" | "text";
export type Tone = "warning" | "danger";

export interface Stat {
  label: string;
  hint: string;
  value: number | null;
  unit: Unit;
  tone?: Tone;
}

export interface TimeChart {
  title: string;
  hint: string;
  unit: Unit;
  /** Capture times in seconds since the epoch (uPlot's x axis). */
  times: number[];
  /** `color` names a colour token (e.g. "warning") for a series that carries a status. */
  series: { label: string; values: (number | null)[]; color?: string }[];
}

export interface BarItem {
  label: string;
  /** Full text when the label is shortened. */
  title?: string;
  /** One value, or two for a split bar. */
  values: number[];
}

export interface BarChart {
  title: string;
  hint: string;
  unit: Unit;
  /** Names of the parts of a split bar; absent for a single value. */
  parts?: [string, string];
  items: BarItem[];
  emptyText: string;
}

export interface TableColumn {
  key: string;
  label: string;
  hint?: string;
  unit: Unit;
  /** Row key holding a short badge (e.g. "Unused") shown after the value. */
  badgeKey?: string;
  /** Long text, shortened to one line with the full value on hover. */
  wide?: boolean;
}

export interface DashboardTable {
  title: string;
  hint: string;
  columns: TableColumn[];
  rows: Record<string, string | number | null>[];
  /** Rows before the table was limited. */
  total: number;
  emptyText: string;
}

export interface DashboardData {
  section: Section;
  range: Range;
  /** ok: data to show · empty: nothing collected yet · unavailable: the view isn't on this database. */
  state: "ok" | "empty" | "unavailable";
  capturedAt: string | null;
  stats: Stat[];
  charts: TimeChart[];
  bars: BarChart[];
  table: DashboardTable | null;
  /** When the database's statistics were last reset (overview only): totals count from here. */
  countersSince?: string | null;
}

type Row = Record<string, unknown>;

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

const sum = (rows: Row[], key: string) => rows.reduce((total, r) => total + (num(r[key]) ?? 0), 0);
const ratio = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : null);
const seconds = (date: Date) => Math.round(date.getTime() / 1000);

function timeOf(value: unknown): number | null {
  if (typeof value !== "string" && !(value instanceof Date)) return null;
  const t = new Date(value).getTime();
  return Number.isFinite(t) ? t : null;
}

/** One line, at most `max` characters, for labels made from SQL text. */
function oneLine(text: string, max = 90) {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function topBy<T>(items: T[], value: (item: T) => number, n = TOP) {
  return [...items].sort((a, b) => value(b) - value(a)).slice(0, n);
}

/* --- overview: pg_stat_database --- */

const DB_COUNTERS = [
  "xact_commit",
  "xact_rollback",
  "blks_hit",
  "blks_read",
  "tup_returned",
  "tup_inserted",
  "tup_updated",
  "tup_deleted",
  "deadlocks",
  "temp_bytes",
] as const;

/** Differences between two pg_stat_database rows, or null when the counters were reset in between. */
function counterDelta(prev: Row, cur: Row) {
  if (prev.stats_reset !== cur.stats_reset) return null;
  const delta: Record<string, number | null> = {};
  for (const key of DB_COUNTERS) {
    const a = num(prev[key]);
    const b = num(cur[key]);
    delta[key] = a === null || b === null ? null : b - a;
  }
  if (Object.values(delta).some((d) => d !== null && d < 0)) return null;
  return delta;
}

const rowOf = (s: SnapshotRecord | undefined) => s?.payload[0];

function overview(
  latest: SnapshotRecord,
  history: SnapshotRecord[]
): Omit<DashboardData, "section" | "range" | "state"> {
  const row = rowOf(latest)!;
  const points = history
    .map((s) => ({ at: s.capturedAt, row: rowOf(s) }))
    .filter((p): p is { at: Date; row: Row } => !!p.row);

  // per interval rates between consecutive captures
  const times: number[] = [];
  const commits: (number | null)[] = [];
  const rollbacks: (number | null)[] = [];
  const hitRate: (number | null)[] = [];
  const rowsRead: (number | null)[] = [];
  const rowsWritten: (number | null)[] = [];
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1]!;
    const cur = points[i]!;
    const minutes = (cur.at.getTime() - prev.at.getTime()) / 60_000;
    const d = minutes > 0 ? counterDelta(prev.row, cur.row) : null;
    const perMin = (v: number | null | undefined) => (d && v !== null && v !== undefined ? v / minutes : null);
    times.push(seconds(cur.at));
    commits.push(perMin(d?.xact_commit));
    rollbacks.push(perMin(d?.xact_rollback));
    const reads = d && d.blks_hit !== null && d.blks_read !== null ? d.blks_hit + d.blks_read : null;
    hitRate.push(d && reads ? ratio(d.blks_hit!, reads) : null);
    rowsRead.push(perMin(d?.tup_returned));
    const written =
      d && d.tup_inserted !== null && d.tup_updated !== null && d.tup_deleted !== null
        ? d.tup_inserted + d.tup_updated + d.tup_deleted
        : null;
    rowsWritten.push(perMin(written));
  }

  // figures over the whole range, falling back to totals since the last reset
  const first = points[0]?.row;
  const span = first && points.length > 1 ? counterDelta(first, row) : null;
  const pick = (key: (typeof DB_COUNTERS)[number]) => (span ? span[key] : num(row[key]));
  const hits = pick("blks_hit") ?? 0;
  const reads = pick("blks_read") ?? 0;
  const commitsInRange = pick("xact_commit") ?? 0;
  const rollbacksInRange = pick("xact_rollback") ?? 0;
  const lastRate = commits.length ? [commits.at(-1), rollbacks.at(-1)] : [null, null];
  const txPerMin =
    lastRate[0] !== null && lastRate[0] !== undefined && lastRate[1] !== null && lastRate[1] !== undefined
      ? lastRate[0] + lastRate[1]
      : null;
  const deadlocks = span ? span.deadlocks : null;
  const scope = span ? "in the selected period" : "since statistics were last reset";

  return {
    capturedAt: latest.capturedAt.toISOString(),
    stats: [
      {
        label: "Connections",
        hint: "Sessions connected to this database right now, not counting QueryLens itself",
        // numbackends includes the collector's own session, which the Connections section leaves out too
        value: num(row.numbackends) === null ? null : Math.max(0, num(row.numbackends)! - 1),
        unit: "count",
      },
      {
        label: "Transactions / min",
        hint: "Committed and rolled back transactions per minute, from the last two collections",
        value: txPerMin,
        unit: "perMinute",
      },
      {
        label: "Cache hit rate",
        hint: `Share of data reads served from memory instead of disk, ${scope}. Healthy databases usually stay above 99%`,
        value: ratio(hits, hits + reads),
        unit: "percent",
        tone: hits + reads > 0 && ratio(hits, hits + reads)! < 90 ? "warning" : undefined,
      },
      {
        label: "Rollback rate",
        hint: `Share of transactions that were rolled back, ${scope}`,
        value: ratio(rollbacksInRange, commitsInRange + rollbacksInRange),
        unit: "percent",
      },
      {
        label: "Deadlocks",
        hint: "Transactions that blocked each other and had to be cancelled, in the selected period",
        value: deadlocks,
        unit: "count",
        tone: deadlocks ? "danger" : undefined,
      },
      {
        label: "Temporary files",
        hint: `Data written to disk because a query ran out of working memory, ${scope}`,
        value: pick("temp_bytes"),
        unit: "bytes",
      },
    ],
    charts: [
      {
        title: "Transactions per minute",
        hint: "Committed and rolled back transactions",
        unit: "perMinute",
        times,
        series: [
          { label: "Committed", values: commits },
          { label: "Rolled back", values: rollbacks },
        ],
      },
      {
        title: "Cache hit rate",
        hint: "Share of reads served from memory",
        unit: "percent",
        times,
        series: [{ label: "Hit rate", values: hitRate }],
      },
      {
        title: "Rows per minute",
        hint: "Rows read by queries and rows inserted, updated or deleted",
        unit: "perMinute",
        times,
        series: [
          { label: "Read", values: rowsRead },
          { label: "Written", values: rowsWritten },
        ],
      },
    ],
    bars: [],
    table: null,
    countersSince: timeOf(row.stats_reset) === null ? null : new Date(timeOf(row.stats_reset)!).toISOString(),
  };
}

/* --- connections: pg_stat_activity --- */

const STATE_LABELS: Record<string, string> = {
  active: "Running a query",
  idle: "Idle",
  "idle in transaction": "Idle in transaction",
  "idle in transaction (aborted)": "Idle in failed transaction",
  "fastpath function call": "Running a function",
  disabled: "Not tracked",
};
const stateLabel = (state: unknown) => (typeof state === "string" ? (STATE_LABELS[state] ?? state) : "Unknown");

/** Client sessions only: background workers that happen to use this database are left out. */
const clientSessions = (rows: Row[]) =>
  rows.filter((r) => r.backend_type === undefined || r.backend_type === "client backend");

function connections(
  latest: SnapshotRecord,
  history: SnapshotRecord[]
): Omit<DashboardData, "section" | "range" | "state"> {
  const now = latest.capturedAt.getTime();
  const sessions = clientSessions(latest.payload);
  const count = (rows: Row[], test: (r: Row) => boolean) => rows.filter(test).length;
  const isIdleTx = (r: Row) => typeof r.state === "string" && r.state.startsWith("idle in transaction");
  const runningFor = (r: Row) => {
    const started = timeOf(r.query_start);
    return started === null ? null : Math.max(0, (now - started) / 1000);
  };
  const busy = sessions.filter((r) => r.state !== "idle" && r.state !== null && r.state !== undefined);
  const longest = busy.reduce<number | null>((max, r) => {
    const s = r.state === "active" ? runningFor(r) : null;
    return s !== null && (max === null || s > max) ? s : max;
  }, null);
  const idleTx = count(sessions, isIdleTx);
  const waiting = count(sessions, (r) => r.wait_event_type === "Lock");

  const byState = new Map<string, number>();
  for (const r of sessions) byState.set(stateLabel(r.state), (byState.get(stateLabel(r.state)) ?? 0) + 1);
  const byApp = new Map<string, number>();
  for (const r of sessions) {
    const name = typeof r.application_name === "string" && r.application_name ? r.application_name : "Unnamed";
    byApp.set(name, (byApp.get(name) ?? 0) + 1);
  }

  const tableRows = busy
    .map((r) => ({
      user: typeof r.usename === "string" ? r.usename : null,
      application: typeof r.application_name === "string" && r.application_name ? r.application_name : null,
      state: stateLabel(r.state),
      runningFor: runningFor(r),
      query: typeof r.query === "string" && r.query ? r.query : null,
    }))
    .sort((a, b) => (b.runningFor ?? -1) - (a.runningFor ?? -1));

  return {
    capturedAt: latest.capturedAt.toISOString(),
    stats: [
      { label: "Sessions", hint: "Client sessions connected to this database", value: sessions.length, unit: "count" },
      {
        label: "Running a query",
        hint: "Sessions executing a query right now",
        value: count(sessions, (r) => r.state === "active"),
        unit: "count",
      },
      {
        label: "Idle",
        hint: "Connected sessions waiting for their next query",
        value: count(sessions, (r) => r.state === "idle"),
        unit: "count",
      },
      {
        label: "Idle in transaction",
        hint: "Sessions that opened a transaction and stopped. They hold locks and block cleanup until they finish",
        value: idleTx,
        unit: "count",
        tone: idleTx > 0 ? "warning" : undefined,
      },
      {
        label: "Waiting on a lock",
        hint: "Sessions blocked by another session's lock",
        value: waiting,
        unit: "count",
        tone: waiting > 0 ? "warning" : undefined,
      },
      {
        label: "Longest running query",
        hint: "How long the oldest query still running has been going",
        value: longest,
        unit: "seconds",
      },
    ],
    charts: [
      {
        title: "Sessions over time",
        hint: "Client sessions by what they were doing at each collection",
        unit: "count",
        times: history.map((s) => seconds(s.capturedAt)),
        series: [
          {
            label: "Running a query",
            values: history.map((s) => count(clientSessions(s.payload), (r) => r.state === "active")),
          },
          { label: "Idle", values: history.map((s) => count(clientSessions(s.payload), (r) => r.state === "idle")) },
          {
            label: "Idle in transaction",
            color: "warning",
            values: history.map((s) => count(clientSessions(s.payload), isIdleTx)),
          },
        ],
      },
    ],
    bars: [
      {
        title: "Sessions by state",
        hint: "What connected sessions are doing right now",
        unit: "count",
        items: topBy([...byState], ([, n]) => n).map(([label, n]) => ({ label, values: [n] })),
        emptyText: "No sessions connected",
      },
      {
        title: "Sessions by application",
        hint: "The application name each client reported when it connected",
        unit: "count",
        items: topBy([...byApp], ([, n]) => n).map(([label, n]) => ({ label, values: [n] })),
        emptyText: "No sessions connected",
      },
    ],
    table: {
      title: "Active sessions",
      hint: "Sessions that are not idle, longest running first",
      columns: [
        { key: "user", label: "User", unit: "text" },
        { key: "application", label: "Application", unit: "text" },
        { key: "state", label: "State", unit: "text" },
        { key: "runningFor", label: "Running for", hint: "Time since the current query started", unit: "seconds" },
        { key: "query", label: "Query", unit: "text", wide: true },
      ],
      rows: tableRows.slice(0, 25),
      total: tableRows.length,
      emptyText: "Every session is idle",
    },
  };
}

/* --- tables: pg_stat_user_tables --- */

const tableName = (r: Row) =>
  r.schemaname === "public" || !r.schemaname ? String(r.relname) : `${String(r.schemaname)}.${String(r.relname)}`;

function tables(latest: SnapshotRecord): Omit<DashboardData, "section" | "range" | "state"> {
  const rows = latest.payload;
  const live = sum(rows, "n_live_tup");
  const dead = sum(rows, "n_dead_tup");
  const deadShare = ratio(dead, live + dead);
  const lastCleaned = (r: Row) => {
    const times = [timeOf(r.last_vacuum), timeOf(r.last_autovacuum)].filter((t): t is number => t !== null);
    return times.length ? Math.max(...times) : null;
  };
  const neverCleaned = rows.filter(
    (r) => lastCleaned(r) === null && (num(r.n_live_tup) ?? 0) + (num(r.n_dead_tup) ?? 0) > 0
  ).length;
  const scans = (r: Row) => (num(r.seq_scan) ?? 0) + (num(r.idx_scan) ?? 0);

  const tableRows = rows
    .map((r) => {
      const l = num(r.n_live_tup) ?? 0;
      const d = num(r.n_dead_tup) ?? 0;
      const cleaned = lastCleaned(r);
      return {
        name: tableName(r),
        rows: l,
        deadShare: ratio(d, l + d),
        indexUse: r.idx_scan === null || r.idx_scan === undefined ? null : ratio(num(r.idx_scan) ?? 0, scans(r)),
        lastCleaned: cleaned === null ? null : new Date(cleaned).toISOString(),
      };
    })
    .sort((a, b) => b.rows - a.rows);

  return {
    capturedAt: latest.capturedAt.toISOString(),
    stats: [
      { label: "Tables", hint: "Tables in this database", value: rows.length, unit: "count" },
      { label: "Rows", hint: "Estimated rows across all tables", value: live, unit: "count" },
      {
        label: "Dead rows",
        hint: "Share of rows that were deleted or replaced but not cleaned up yet. Above 20% slows queries down",
        value: deadShare,
        unit: "percent",
        tone: deadShare !== null && deadShare > 20 ? "warning" : undefined,
      },
      {
        label: "Never cleaned",
        hint: "Tables with data that have never been vacuumed, by hand or automatically",
        value: neverCleaned,
        unit: "count",
      },
    ],
    charts: [],
    bars: [
      {
        title: "Largest tables",
        hint: "Estimated rows per table",
        unit: "count",
        items: topBy(rows, (r) => num(r.n_live_tup) ?? 0)
          .filter((r) => (num(r.n_live_tup) ?? 0) > 0)
          .map((r) => ({ label: tableName(r), values: [num(r.n_live_tup) ?? 0] })),
        emptyText: "Every table is empty",
      },
      {
        title: "Most dead rows",
        hint: "Rows waiting to be cleaned up by vacuum",
        unit: "count",
        items: topBy(rows, (r) => num(r.n_dead_tup) ?? 0)
          .filter((r) => (num(r.n_dead_tup) ?? 0) > 0)
          .map((r) => ({ label: tableName(r), values: [num(r.n_dead_tup) ?? 0] })),
        emptyText: "No dead rows",
      },
      {
        title: "How tables are read",
        hint: "Index lookups find rows directly; full scans read the whole table, which is slow on large tables",
        unit: "count",
        parts: ["Index lookups", "Full scans"],
        items: topBy(rows, scans)
          .filter((r) => scans(r) > 0)
          .map((r) => ({ label: tableName(r), values: [num(r.idx_scan) ?? 0, num(r.seq_scan) ?? 0] })),
        emptyText: "No table has been read yet",
      },
    ],
    table: {
      title: "All tables",
      hint: "Largest first",
      columns: [
        { key: "name", label: "Table", unit: "text" },
        { key: "rows", label: "Rows", hint: "Estimated live rows", unit: "count" },
        { key: "deadShare", label: "Dead rows", hint: "Share of rows waiting to be cleaned up", unit: "percent" },
        {
          key: "indexUse",
          label: "Index use",
          hint: "Share of reads that used an index instead of scanning the whole table",
          unit: "percent",
        },
        {
          key: "lastCleaned",
          label: "Last cleaned",
          hint: "Most recent vacuum, by hand or automatic",
          unit: "timestamp",
        },
      ],
      rows: tableRows,
      total: tableRows.length,
      emptyText: "This database has no tables",
    },
  };
}

/* --- indexes: pg_stat_user_indexes --- */

function indexes(latest: SnapshotRecord): Omit<DashboardData, "section" | "range" | "state"> {
  const rows = latest.payload;
  const unused = rows.filter((r) => (num(r.idx_scan) ?? 0) === 0).length;
  const tableRows = rows
    .map((r) => ({
      name: String(r.indexrelname),
      table: tableName(r),
      used: num(r.idx_scan),
      rowsRead: num(r.idx_tup_read),
      badge: (num(r.idx_scan) ?? 0) === 0 ? "Unused" : null,
    }))
    .sort((a, b) => (b.used ?? 0) - (a.used ?? 0));

  return {
    capturedAt: latest.capturedAt.toISOString(),
    stats: [
      { label: "Indexes", hint: "Indexes on tables in this database", value: rows.length, unit: "count" },
      {
        label: "Unused indexes",
        hint: "Indexes never used since statistics were last reset. They slow down writes and take space, so they may be worth removing",
        value: unused,
        unit: "count",
        tone: unused > 0 ? "warning" : undefined,
      },
      {
        label: "Index lookups",
        hint: "Times any index was used, since statistics were last reset",
        value: sum(rows, "idx_scan"),
        unit: "count",
      },
    ],
    charts: [],
    bars: [
      {
        title: "Most used indexes",
        hint: "Times each index was used",
        unit: "count",
        items: topBy(rows, (r) => num(r.idx_scan) ?? 0)
          .filter((r) => (num(r.idx_scan) ?? 0) > 0)
          .map((r) => ({
            label: String(r.indexrelname),
            title: `${String(r.indexrelname)} on ${tableName(r)}`,
            values: [num(r.idx_scan) ?? 0],
          })),
        emptyText: "No index has been used yet",
      },
    ],
    table: {
      title: "All indexes",
      hint: "Most used first",
      columns: [
        { key: "name", label: "Index", unit: "text", badgeKey: "badge" },
        { key: "table", label: "Table", unit: "text" },
        { key: "used", label: "Times used", unit: "count" },
        { key: "rowsRead", label: "Rows read", hint: "Index entries read by those lookups", unit: "count" },
      ],
      rows: tableRows,
      total: tableRows.length,
      emptyText: "This database has no indexes",
    },
  };
}

/* --- queries: pg_stat_statements --- */

function queries(latest: SnapshotRecord): Omit<DashboardData, "section" | "range" | "state"> {
  // column names changed in PostgreSQL 13 (total_time → total_exec_time)
  const rows = latest.payload
    .filter((r) => typeof r.query === "string")
    .map((r) => {
      const calls = num(r.calls) ?? 0;
      const total = num(r.total_exec_time) ?? num(r.total_time) ?? 0;
      return {
        query: String(r.query),
        calls,
        total,
        mean: num(r.mean_exec_time) ?? num(r.mean_time) ?? (calls ? total / calls : null),
      };
    });
  const totalCalls = rows.reduce((t, r) => t + r.calls, 0);
  const totalTime = rows.reduce((t, r) => t + r.total, 0);
  const sorted = [...rows].sort((a, b) => b.total - a.total);

  return {
    capturedAt: latest.capturedAt.toISOString(),
    stats: [
      {
        label: "Distinct queries",
        hint: "Different queries recorded, with their values replaced by placeholders",
        value: rows.length,
        unit: "count",
      },
      {
        label: "Runs",
        hint: "Times those queries ran, since query statistics were last reset",
        value: totalCalls,
        unit: "count",
      },
      { label: "Total time", hint: "Time spent running them", value: totalTime, unit: "ms" },
      {
        label: "Average time",
        hint: "Average time per run across all queries",
        value: totalCalls ? totalTime / totalCalls : null,
        unit: "ms",
      },
    ],
    charts: [],
    bars: [
      {
        title: "Most time spent",
        hint: "Queries ranked by the total time spent running them",
        unit: "ms",
        items: sorted
          .slice(0, TOP)
          .filter((r) => r.total > 0)
          .map((r) => ({ label: oneLine(r.query, 60), title: oneLine(r.query, 2000), values: [r.total] })),
        emptyText: "No query has run yet",
      },
    ],
    table: {
      title: "Top queries",
      hint: "Most total time first",
      columns: [
        { key: "query", label: "Query", unit: "text", wide: true },
        { key: "calls", label: "Runs", unit: "count" },
        { key: "mean", label: "Average time", unit: "ms" },
        { key: "total", label: "Total time", unit: "ms" },
        {
          key: "share",
          label: "Share of time",
          hint: "Share of the time spent on all recorded queries",
          unit: "percent",
        },
      ],
      rows: sorted.slice(0, 50).map((r) => ({
        query: oneLine(r.query, 2000),
        calls: r.calls,
        mean: r.mean,
        total: r.total,
        share: ratio(r.total, totalTime),
      })),
      total: sorted.length,
      emptyText: "No queries recorded yet",
    },
  };
}

/* --- entry point --- */

const empty = (section: Section, range: Range, state: DashboardData["state"]): DashboardData => ({
  section,
  range,
  state,
  capturedAt: null,
  stats: [],
  charts: [],
  bars: [],
  table: null,
});

/** Everything one dashboard section shows, for one registered database. */
export async function dashboardSection(databaseId: string, section: Section, range: Range): Promise<DashboardData> {
  const info = DASHBOARD_SECTIONS.find((s) => s.value === section);
  if (!info) throw new Error(`Unknown dashboard section: ${section}`);
  const view = info.view;
  const [latest] = await latestSnapshots(databaseId, view);
  // the overview needs this database's own row; an older snapshot may not have one
  if (latest && section === "overview" && !rowOf(latest)) return empty(section, range, "unavailable");
  if (!latest) {
    const views = await listViews(databaseId);
    return empty(section, range, views.some((v) => v.available) ? "unavailable" : "empty");
  }

  // a view without a summary: the page shows its columns
  if (!info.builtIn) return { ...empty(section, range, "ok"), capturedAt: latest.capturedAt.toISOString() };

  const since = new Date(latest.capturedAt.getTime() - RANGES[range] * 60 * 60 * 1000);
  const needsHistory = section === "overview" || section === "connections";
  const history = needsHistory ? await snapshotHistory(databaseId, view, since, MAX_POINTS) : [];

  const body =
    section === "overview"
      ? overview(latest, history)
      : section === "connections"
        ? connections(latest, history)
        : section === "tables"
          ? tables(latest)
          : section === "indexes"
            ? indexes(latest)
            : queries(latest);
  return { section, range, state: "ok", ...body };
}
