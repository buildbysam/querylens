import { getJson } from "../../lib/http.js";
import { relativeTime } from "../../lib/time.js";
import { drawTimeChart } from "./charts.js";
import { formatExact, formatRaw, formatValue } from "./format.js";
import { columnLabel } from "./labels.js";
import { columnKind } from "./raw-columns.js";

/**
 * database dashboard
 * initial state comes from a `<script type="application/json">` rendered by the server:
 * `{ database, section, range, data, hasAny, pollMs, sections: [{ value, label, view }] }`.
 * polls the current section while the tab is visible and redraws in place.
 *
 * @param {string} configId id of the JSON config element
 */
export function dashboard(configId) {
  const config = JSON.parse(document.getElementById(configId).textContent);
  // uPlot instances live outside Alpine's reactive state: Alpine would wrap them in proxies
  let charts = [];

  return {
    database: config.database,
    section: config.section,
    range: config.range,
    data: config.data,
    sections: config.sections,
    status: config.data?.state ?? "empty",
    fetching: false,
    failed: false,
    now: Date.now(),
    lastFetchAt: Date.now(),
    requestSeq: 0,
    /** Cursor position per chart index, for the legend values. */
    hover: {},
    raw: { open: false, status: "idle", snapshot: null, columns: [], forSection: null },

    init() {
      this.$watch("section", () => this.onSelectionChange(true));
      this.$watch("range", () => this.onSelectionChange(false));
      this.$nextTick(() => this.drawCharts());
      this.openRawForColumnsOnly();
      setInterval(() => {
        this.now = Date.now();
      }, 1000);
      setInterval(() => {
        if (document.visibilityState === "visible") this.load(false);
      }, config.pollMs);
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible" && Date.now() - this.lastFetchAt >= config.pollMs) this.load(false);
      });
    },

    destroy() {
      charts.forEach((c) => c.destroy());
      charts = [];
    },

    /* --- derived --- */

    get sectionInfo() {
      return this.sections.find((s) => s.value === this.section) ?? this.sections[0];
    },
    /** A collected view without a dashboard summary: its columns are the whole section. */
    get columnsOnly() {
      return !this.sectionInfo.builtIn;
    },
    get usesRange() {
      return this.section === "overview" || this.section === "connections";
    },
    get updatedLabel() {
      return this.data?.capturedAt ? relativeTime(this.now - new Date(this.data.capturedAt).getTime()) : "";
    },
    get countersSinceLabel() {
      return this.data?.countersSince ? new Date(this.data.countersSince).toLocaleString() : "";
    },

    /* --- loading --- */

    onSelectionChange(sectionChanged) {
      const url = new URL(window.location.href);
      url.searchParams.set("database", this.database);
      url.searchParams.set("section", this.section);
      url.searchParams.set("range", this.range);
      url.searchParams.delete("view");
      history.replaceState(null, "", url.pathname + url.search);
      if (sectionChanged) {
        this.destroy();
        this.data = null;
        this.status = "loading";
        this.raw = { open: false, status: "idle", snapshot: null, columns: [], forSection: null };
      }
      this.load(true);
    },

    refresh() {
      this.load(true);
      if (this.raw.open) this.loadRaw();
    },

    async load(manual) {
      if (this.fetching && !manual) return;
      const seq = ++this.requestSeq;
      const { section, range } = this;
      this.fetching = true;
      try {
        const query = new URLSearchParams({ database: this.database, section, range });
        const body = await getJson(`/api/dashboard?${query}`);
        // a newer request (or a section / range change) superseded this one
        if (seq !== this.requestSeq || section !== this.section || range !== this.range) return;
        this.failed = false;
        this.lastFetchAt = Date.now();
        this.destroy();
        this.data = body.data;
        this.status = body.data.state;
        this.hover = {};
        this.$nextTick(() => this.drawCharts());
        this.openRawForColumnsOnly();
      } catch {
        if (seq !== this.requestSeq) return;
        this.failed = true;
        if (!this.data) this.status = "error";
      } finally {
        if (seq === this.requestSeq) this.fetching = false;
      }
    },

    /* --- charts --- */

    hasLine(chart) {
      return chart.times.length >= 2 && chart.series.some((s) => s.values.some((v) => v !== null));
    },

    drawCharts() {
      this.destroy();
      if (!this.data) return;
      this.$root.querySelectorAll("[data-chart]").forEach((el) => {
        const index = Number(el.dataset.chart);
        const chart = this.data.charts[index];
        if (!chart || !this.hasLine(chart)) return;
        el.replaceChildren();
        charts.push(drawTimeChart(el, chart, (i) => (this.hover = { ...this.hover, [index]: i })));
      });
    },

    /** Value shown in a legend: under the cursor, otherwise the latest non-empty point. */
    legendValue(chartIndex, seriesIndex) {
      const chart = this.data?.charts[chartIndex];
      if (!chart) return "-";
      const values = chart.series[seriesIndex].values;
      const at = this.hover[chartIndex];
      let value = at !== null && at !== undefined ? values[at] : null;
      if (at === null || at === undefined) {
        for (let i = values.length - 1; i >= 0 && value === null; i--) value = values[i];
      }
      return formatValue(value, chart.unit);
    },

    legendTime(chartIndex) {
      const chart = this.data?.charts[chartIndex];
      const at = this.hover[chartIndex];
      if (!chart || at === null || at === undefined) return "Latest";
      return new Date(chart.times[at] * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    },

    /** Text alternative for a chart: the latest value of each series. */
    chartSummary(chart, chartIndex) {
      return `${chart.title}: ${chart.series.map((s, i) => `${s.label} ${this.legendValue(chartIndex, i)}`).join(", ")}`;
    },

    /* --- bars --- */

    barTotal(item) {
      return item.values.reduce((a, b) => a + b, 0);
    },
    barMax(bar) {
      return Math.max(1, ...bar.items.map((item) => this.barTotal(item)));
    },
    barWidth(bar, value) {
      return `${Math.max(0.5, (value / this.barMax(bar)) * 100)}%`;
    },
    barValue(bar, item) {
      if (!bar.parts) return formatValue(item.values[0], bar.unit, { short: true });
      return item.values.map((v) => formatValue(v, bar.unit, { short: true })).join(" / ");
    },
    barTitle(bar, item) {
      const name = item.title ?? item.label;
      if (!bar.parts) return `${name}: ${formatExact(item.values[0], bar.unit)}`;
      return `${name}: ${bar.parts.map((p, i) => `${p} ${formatExact(item.values[i], bar.unit)}`).join(", ")}`;
    },

    /* --- formatting helpers for the template --- */

    fmt(value, unit) {
      return formatValue(value, unit, { now: this.now });
    },
    fmtShort(value, unit) {
      return formatValue(value, unit, { short: true, now: this.now });
    },
    exact(value, unit) {
      return formatExact(value, unit);
    },
    isNumeric(column) {
      return column.unit !== "text" && column.unit !== "timestamp";
    },

    /* --- all columns (raw snapshot) --- */

    openRawForColumnsOnly() {
      if (this.columnsOnly && this.status === "ok" && !this.raw.open) this.toggleRaw();
    },

    toggleRaw() {
      this.raw.open = !this.raw.open;
      if (this.raw.open && this.raw.forSection !== this.section) this.loadRaw();
    },

    async loadRaw() {
      const view = this.sectionInfo.view;
      const section = this.section;
      this.raw.status = "loading";
      try {
        const query = new URLSearchParams({ database: this.database, view });
        const body = await getJson(`/api/snapshots/latest?${query}`);
        if (section !== this.section) return;
        const snapshot = body.data?.[0] ?? null;
        const rows = snapshot?.payload ?? [];
        this.raw.snapshot = snapshot;
        this.raw.columns = rows.length
          ? Object.keys(rows[0]).map((key) => ({ key, kind: columnKind(key, rows), ...columnLabel(view, key) }))
          : [];
        this.raw.forSection = section;
        this.raw.status = snapshot ? "ready" : "empty";
      } catch {
        if (section === this.section) this.raw.status = "error";
      }
    },

    rawCell(value, key) {
      return formatRaw(value, key);
    },
  };
}
