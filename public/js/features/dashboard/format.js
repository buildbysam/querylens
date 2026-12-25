// Number formatting for the dashboard. Every value arrives with a unit from the server
// (count, percent, ms, seconds, bytes, perMinute, timestamp, text) and is formatted here,
// so the same number reads the same way in a tile, a chart and a table.

import { relativeTime } from "../../lib/time.js";

const whole = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });
const oneDecimal = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

function count(value, short) {
  if (short && Math.abs(value) >= 10_000) return compact.format(value);
  return Math.abs(value) < 10 && !Number.isInteger(value) ? oneDecimal.format(value) : whole.format(value);
}

function percent(value) {
  if (value > 0 && value < 0.1) return "<0.1%";
  // near 100% the second decimal matters (99.95% vs 99.5% is a real difference for cache hits)
  if (value >= 99 && value < 100) return `${value.toFixed(2)}%`;
  return `${oneDecimal.format(value)}%`;
}

/** 0.4 ms, 12 ms, 3.2 s, 4m 10s, 2h 5m, 3d 4h. */
function milliseconds(ms) {
  if (ms < 1) return `${ms.toFixed(2)} ms`;
  if (ms < 1000) return `${oneDecimal.format(ms)} ms`;
  if (ms < 60_000) return `${oneDecimal.format(ms / 1000)} s`;
  return duration(ms / 1000);
}

function duration(totalSeconds) {
  const s = Math.round(totalSeconds);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

function bytes(value) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let n = value;
  let i = 0;
  while (Math.abs(n) >= 1024 && i < units.length - 1) {
    n /= 1024;
    i += 1;
  }
  return `${i === 0 ? whole.format(n) : oneDecimal.format(n)} ${units[i]}`;
}

/**
 * Formats one value. `short` shortens large counts (1.2M) for tiles and chart axes.
 * `now` is used for timestamps ("3h ago").
 */
export function formatValue(value, unit, { short = false, now = Date.now() } = {}) {
  if (unit === "timestamp") {
    if (!value) return "Never";
    return relativeTime(now - new Date(value).getTime());
  }
  if (value === null || value === undefined || value === "") return "-";
  if (unit === "text") return String(value);
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  switch (unit) {
    case "percent":
      return percent(n);
    case "ms":
      return milliseconds(n);
    case "seconds":
      return duration(n);
    case "bytes":
      return bytes(n);
    case "perMinute":
    case "count":
    default:
      return count(n, short);
  }
}

/** Exact form of a value for hover text, e.g. 1,234,567 behind a tile that shows 1.2M. */
export function formatExact(value, unit) {
  if (value === null || value === undefined) return "";
  if (unit === "timestamp") return value ? new Date(value).toLocaleString() : "Never";
  if ((unit === "count" || unit === "perMinute") && Number.isFinite(Number(value))) {
    return new Intl.NumberFormat("en", { maximumFractionDigits: 2 }).format(Number(value));
  }
  return formatValue(value, unit);
}

// ids and process numbers read as identifiers, so they are never grouped (16385, not 16,385)
const ID_KEY = /(^|_)(id|oid|pid|relid|indexrelid|datid|dbid|userid|usesysid|queryid|xid|xmin)$/;

/** Raw snapshot cells: numbers grouped, timestamps readable, JSON for objects. */
export function formatRaw(value, key = "") {
  if (value === null || value === undefined) return "-";
  if (ID_KEY.test(key) && (typeof value === "number" || typeof value === "string")) return String(value);
  if (typeof value === "number") return new Intl.NumberFormat("en", { maximumFractionDigits: 3 }).format(value);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "object") return JSON.stringify(value);
  if (/^-?\d+$/.test(value) && value.length < 16) return whole.format(Number(value));
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(value)) {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return date.toLocaleString();
  }
  return String(value);
}
