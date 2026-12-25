// column kinds for the "All columns" table: every cell that looks like an ID, timestamp,
// duration, size or number is set in mono, and numbers are right-aligned.

const MONO_KEY =
  /(^|_)(id|oid|pid|relid|indexrelid|datid|queryid|xid|lsn|ip|addr|port|size|bytes|time|start|query)($|_)|_at$|^backend_|^client_/;
const NUMERIC_TEXT = /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i;
const TIMESTAMP_TEXT = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/;
const INTERVAL_TEXT = /^-?(\d+ days? )?\d{2}:\d{2}:\d{2}/;
const SAMPLE_ROWS = 50;

/** "numeric" (right-aligned mono), "mono" or "text", from the first non-null value and the key. */
export function columnKind(key, rows) {
  const sample = rows.slice(0, SAMPLE_ROWS).find((row) => row[key] !== null && row[key] !== undefined)?.[key];
  if (typeof sample === "number") return "numeric";
  if (typeof sample === "string" && NUMERIC_TEXT.test(sample)) return "numeric";
  if (typeof sample === "boolean" || (sample !== null && typeof sample === "object")) return "mono";
  if (typeof sample === "string" && (TIMESTAMP_TEXT.test(sample) || INTERVAL_TEXT.test(sample))) return "mono";
  if (MONO_KEY.test(key)) return "mono";
  return "text";
}
