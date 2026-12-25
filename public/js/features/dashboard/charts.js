// Time-series charts on uPlot, styled from the design tokens in src/global.css.
// Colours are read from the CSS variables at draw time, so the palette stays defined once.
// uPlot's own legend is off: the dashboard renders a legend in HTML that shows the values
// under the cursor, which reads better and works with screen readers.

import uPlot from "../../vendor/uplot.js";
import { formatValue } from "./format.js";

const HEIGHT = 200;

function token(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(`--color-${name}`).trim();
}

/** The chart series colours, in order (chart-1 … chart-6). */
export function seriesColors() {
  return [1, 2, 3, 4, 5, 6].map((i) => token(`chart-${i}`));
}

/** `#rrggbb` → `rgba(r, g, b, alpha)` for area fills. */
function withAlpha(hex, alpha) {
  const value = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16));
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** y axis range: percentages zoom in on the data but never pass 100; everything else starts at 0. */
function yRange(unit) {
  return (_u, min, max) => {
    if (unit === "percent") {
      const low = min === null ? 0 : Math.max(0, Math.floor(min - Math.max(1, (100 - min) * 0.5)));
      return [low, 100];
    }
    const top = max === null || max <= 0 ? 1 : max * 1.15;
    return [0, top];
  };
}

/**
 * Draws one chart into `el`. `chart` is a TimeChart from the dashboard API.
 * `onHover(index | null)` is called as the cursor moves. Returns `{ destroy() }`.
 */
export function drawTimeChart(el, chart, onHover) {
  const colors = seriesColors();
  const muted = token("text-muted");
  const grid = token("border-subtle");
  const font = `11px ${getComputedStyle(document.body).fontFamily}`;
  const axis = {
    stroke: muted,
    font,
    grid: { stroke: grid, width: 1 },
    ticks: { stroke: grid, width: 1, size: 4 },
  };

  const options = {
    width: Math.max(el.clientWidth, 200),
    height: HEIGHT,
    padding: [8, 8, 0, 0],
    legend: { show: false },
    cursor: {
      drag: { x: false, y: false },
      points: { size: 7, width: 2, fill: token("surface") },
    },
    scales: { x: { time: true }, y: { range: yRange(chart.unit) } },
    axes: [
      // time labels carry a date line on the first tick, so they need more room than the default
      { ...axis, space: 90 },
      {
        ...axis,
        size: 56,
        values: (_u, ticks) => ticks.map((v) => formatValue(v, chart.unit, { short: true })),
      },
    ],
    series: [
      {},
      ...chart.series.map((s, i) => ({
        label: s.label,
        stroke: s.color ? token(s.color) : colors[i % colors.length],
        width: 2,
        // only the first series is filled, so overlapping lines stay readable
        fill: i === 0 ? withAlpha(s.color ? token(s.color) : colors[0], 0.12) : undefined,
        points: { show: false },
        spanGaps: false,
      })),
    ],
    hooks: {
      setCursor: [(u) => onHover(u.cursor.idx ?? null)],
    },
  };

  const plot = new uPlot(options, [chart.times, ...chart.series.map((s) => s.values)], el);
  const resize = new ResizeObserver(() => plot.setSize({ width: Math.max(el.clientWidth, 200), height: HEIGHT }));
  resize.observe(el);

  return {
    destroy() {
      resize.disconnect();
      plot.destroy();
    },
  };
}
