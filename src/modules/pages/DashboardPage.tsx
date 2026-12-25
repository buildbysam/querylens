import type { DashboardData, Range, Section, SectionInfo } from "@/modules/dashboard/service.js";
import type { DatabaseSummary } from "@/modules/databases/types.js";
import { cx } from "@/shared/lib/cx.js";
import { scriptJson } from "@/shared/lib/script-json.js";
import { alpineData, PAGE_SCRIPTS } from "@/shared/views/assets.js";
import { Button } from "@/shared/views/components/Button.js";
import { DatabasePill, type PillDatabase } from "@/shared/views/components/DatabasePill.js";
import { tdClass, thClass, trClass } from "@/shared/views/components/DataTable.js";
import { EmptyState } from "@/shared/views/components/EmptyState.js";
import { Icon } from "@/shared/views/components/Icon.js";
import { SegmentedControl } from "@/shared/views/components/SegmentedControl.js";
import type { SystemStatus } from "@/shared/views/components/Sidebar.js";
import { Skeleton, SkeletonRows } from "@/shared/views/components/Skeleton.js";
import type { CurrentUser } from "@/shared/views/components/TopBar.js";
import { AppLayout } from "@/shared/views/layouts/AppLayout.js";
import type { Child } from "hono/jsx";

const POLL_MS = 30_000;
const CONFIG_ID = "dashboard-config";

export interface DashboardPageProps {
  user: CurrentUser;
  systemStatus: SystemStatus;
  databases: DatabaseSummary[];
  /** Absent when no database is registered. */
  selected?: DatabaseSummary;
  sections: SectionInfo[];
  section: Section;
  range: Range;
  data: DashboardData | null;
  intervalSeconds: number;
}

const pillStatus = {
  connected: { status: "success", statusLabel: "Connected" },
  unreachable: { status: "danger", statusLabel: "Unreachable" },
  pending: { status: "muted", statusLabel: "Pending" },
} as const;

const RANGE_SEGMENTS = [
  { value: "1h", label: "1 hour" },
  { value: "6h", label: "6 hours" },
  { value: "24h", label: "24 hours" },
];

const card = "border-border-subtle bg-surface rounded-xl border";
const cardHeader =
  "border-border-subtle flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b px-5 py-3";
const cardTitle = "text-text-primary text-sm font-semibold";
const cardHint = "text-text-muted text-xs";
const label = "text-2xs tracking-label text-text-muted font-semibold uppercase";
const toneClass =
  "stat.tone === 'danger' ? 'text-danger' : stat.tone === 'warning' ? 'text-warning' : 'text-text-primary'";

function PageHeader({ subtitle, children }: { subtitle?: Child; children?: Child }) {
  return (
    <div class="flex flex-wrap items-end justify-between gap-4">
      <div class="min-w-0">
        <h1 class="tracking-heading text-text-primary text-xl font-semibold">Dashboard</h1>
        <p class="text-text-muted mt-1 text-sm">{subtitle ?? "Read-only statistics for your databases"}</p>
      </div>
      {children}
    </div>
  );
}

function NoDatabases({ user, systemStatus }: Pick<DashboardPageProps, "user" | "systemStatus">) {
  return (
    <AppLayout
      title="Dashboard"
      active="dashboard"
      user={user}
      systemStatus={systemStatus}
      script={PAGE_SCRIPTS.dashboard}
    >
      <PageHeader />
      <div class={card}>
        <EmptyState
          icon="database"
          title="No databases registered yet"
          description="Register a PostgreSQL database to begin collecting statistics."
          action={
            <Button variant="primary" icon="plus" href="/app/databases?register=1">
              Register Database
            </Button>
          }
        />
      </div>
    </AppLayout>
  );
}

/** Headline figures: label (with an explanation on hover) over a large value. */
function StatTiles() {
  return (
    <dl
      class="grid grid-cols-2 gap-4"
      x-bind:class="data.stats.length >= 5 ? 'md:grid-cols-3 2xl:grid-cols-6' : data.stats.length === 4 ? 'lg:grid-cols-4' : 'md:grid-cols-3'"
    >
      <template x-for="stat in data.stats" x-bind:key="stat.label">
        <div class={cx(card, "flex min-w-0 flex-col gap-2 px-5 py-4")}>
          <dt class={cx(label, "flex items-center gap-1.5")}>
            <span class="truncate" x-text="stat.label" />
            <span class="text-text-muted shrink-0 cursor-help" x-bind:title="stat.hint" aria-hidden="true">
              <Icon name="info" size={14} />
            </span>
            <span class="sr-only" x-text="stat.hint" />
          </dt>
          <dd
            class="truncate font-mono text-xl font-semibold tabular-nums"
            x-bind:class={toneClass}
            x-bind:title="exact(stat.value, stat.unit)"
            x-text="fmtShort(stat.value, stat.unit)"
          />
        </div>
      </template>
    </dl>
  );
}

/** Time-series charts (uPlot) with an HTML legend that follows the cursor. */
function TimeCharts() {
  return (
    <div class="grid gap-4 xl:grid-cols-2" x-show="data.charts.length > 0">
      <template x-for="(chart, ci) in data.charts" x-bind:key="section + chart.title">
        <section
          class={cx(card, "min-w-0")}
          x-bind:class="data.charts.length % 2 === 1 && ci === 0 ? 'xl:col-span-2' : ''"
        >
          <div class={cardHeader}>
            <h3 class={cardTitle} x-text="chart.title" />
            <p class={cardHint} x-text="chart.hint" />
          </div>
          <div class="px-5 pt-3 pb-4">
            <div class="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs" x-show="hasLine(chart)">
              <span class="text-text-muted font-mono" x-text="legendTime(ci)" />
              <template x-for="(s, si) in chart.series" x-bind:key="s.label">
                <span class="flex items-center gap-1.5">
                  <span
                    class="size-2 shrink-0 rounded-full"
                    x-bind:style="`background-color: var(--color-${s.color ?? `chart-${(si % 6) + 1}`})`"
                    aria-hidden="true"
                  />
                  <span class="text-text-secondary" x-text="s.label" />
                  <span class="text-text-primary font-mono tabular-nums" x-text="legendValue(ci, si)" />
                </span>
              </template>
            </div>
            <div
              class="h-50 w-full"
              x-show="hasLine(chart)"
              x-bind:data-chart="ci"
              role="img"
              x-bind:aria-label="chartSummary(chart, ci)"
            />
            <div
              x-show="!hasLine(chart)"
              class="text-text-muted flex h-50 flex-col items-center justify-center gap-2 text-sm"
            >
              <Icon name="clock" size={20} />
              <p>This chart fills in after a few more collections.</p>
            </div>
          </div>
        </section>
      </template>
    </div>
  );
}

/** Ranked horizontal bars; split bars show two parts side by side. */
function BarCharts() {
  return (
    <div
      class="grid gap-4"
      x-show="data.bars.length > 0"
      x-bind:class="data.bars.length === 3 ? 'xl:grid-cols-3' : data.bars.length > 1 ? 'lg:grid-cols-2' : ''"
    >
      <template x-for="bar in data.bars" x-bind:key="section + bar.title">
        <section class={cx(card, "min-w-0")}>
          <div class={cardHeader}>
            <h3 class={cardTitle} x-text="bar.title" />
            <template x-if="bar.parts">
              <div class="flex items-center gap-3 text-xs">
                <span class="text-text-secondary flex items-center gap-1.5">
                  <span class="bg-chart-1 size-2 rounded-full" aria-hidden="true" />
                  <span x-text="bar.parts[0]" />
                </span>
                <span class="text-text-secondary flex items-center gap-1.5">
                  <span class="bg-chart-2 size-2 rounded-full" aria-hidden="true" />
                  <span x-text="bar.parts[1]" />
                </span>
              </div>
            </template>
          </div>
          <div class="px-5 py-4">
            <p class={cx(cardHint, "mb-3")} x-text="bar.hint" />
            <ol class="flex flex-col gap-3" x-show="bar.items.length > 0">
              <template x-for="item in bar.items" x-bind:key="item.label">
                <li class="flex flex-col gap-1.5" x-bind:title="barTitle(bar, item)">
                  <div class="flex items-baseline justify-between gap-3 text-sm">
                    <span class="text-text-secondary truncate font-mono" x-text="item.label" />
                    <span class="text-text-primary shrink-0 font-mono tabular-nums" x-text="barValue(bar, item)" />
                  </div>
                  <div class="bg-elevated flex h-1.5 overflow-hidden rounded-full" aria-hidden="true">
                    <div class="bg-chart-1 h-full" x-bind:style="`width: ${barWidth(bar, item.values[0])}`" />
                    <template x-if="item.values.length > 1">
                      <div class="bg-chart-2 h-full" x-bind:style="`width: ${barWidth(bar, item.values[1])}`" />
                    </template>
                  </div>
                </li>
              </template>
            </ol>
            <p
              x-show="bar.items.length === 0"
              class="text-text-muted py-6 text-center text-sm"
              x-text="bar.emptyText"
            />
          </div>
        </section>
      </template>
    </div>
  );
}

/** The section's one short table. */
function SummaryTable() {
  return (
    <template x-if="data.table">
      <section class={cx(card, "overflow-hidden")}>
        <div class={cardHeader}>
          <h3 class={cardTitle} x-text="data.table.title" />
          <p class={cardHint}>
            <span x-text="data.table.hint" />
            <span x-show="data.table.total > data.table.rows.length">
              {" · "}showing <span class="font-mono" x-text="data.table.rows.length" /> of{" "}
              <span class="font-mono" x-text="data.table.total" />
            </span>
          </p>
        </div>
        <div class="max-h-120 overflow-auto" x-show="data.table.rows.length > 0">
          <table class="w-full border-collapse">
            <caption class="sr-only" x-text="data.table.title" />
            <thead>
              <tr>
                <template x-for="col in data.table.columns" x-bind:key="col.key">
                  <th
                    scope="col"
                    class={thClass}
                    x-bind:class="isNumeric(col) ? 'text-right' : 'text-left'"
                    x-bind:title="col.hint"
                    x-text="col.label"
                  />
                </template>
              </tr>
            </thead>
            <tbody>
              <template x-for="(row, ri) in data.table.rows" x-bind:key="ri">
                <tr class={trClass}>
                  <template x-for="col in data.table.columns" x-bind:key="col.key">
                    <td
                      x-bind:class={`isNumeric(col) ? '${tdClass({ numeric: true })}' : col.wide ? '${cx(tdClass({ mono: true }), "max-w-xl truncate")}' : '${cx(tdClass(), "max-w-xs truncate")}'`}
                      x-bind:title="col.wide || col.unit === 'timestamp' ? exact(row[col.key], col.unit) : null"
                    >
                      <span
                        x-bind:class="row[col.key] === null && col.unit !== 'timestamp' ? 'text-text-muted' : ''"
                        x-text="fmt(row[col.key], col.unit)"
                      />
                      <template x-if="col.badgeKey && row[col.badgeKey]">
                        <span
                          class="text-2xs tracking-label border-warning/40 bg-warning-bg/30 text-warning ml-2 rounded-sm border px-1.5 py-0.5 font-semibold uppercase"
                          x-text="row[col.badgeKey]"
                        />
                      </template>
                    </td>
                  </template>
                </tr>
              </template>
            </tbody>
          </table>
        </div>
        <p
          x-show="data.table.rows.length === 0"
          class="text-text-muted px-5 py-8 text-center text-sm"
          x-text="data.table.emptyText"
        />
      </section>
    </template>
  );
}

/** Collapsed panel with every column of the latest snapshot, under readable names. */
function AllColumns() {
  return (
    <section class={cx(card, "overflow-hidden")} x-show="status === 'ok'">
      <button
        type="button"
        class="hover:bg-hover ease-standard flex w-full items-center justify-between gap-4 px-5 py-3 text-left transition-colors duration-150"
        x-on:click="toggleRaw()"
        x-bind:aria-expanded="raw.open.toString()"
        aria-controls="all-columns"
      >
        <span>
          <span class={cx(cardTitle, "block")}>All columns</span>
          <span class={cardHint}>Every value PostgreSQL reported in the latest collection, under readable names</span>
        </span>
        <span class="text-text-muted transition-transform duration-150" x-bind:class="raw.open ? 'rotate-180' : ''">
          <Icon name="chevron-down" size={16} />
        </span>
      </button>
      <div id="all-columns" x-show="raw.open" x-cloak class="border-border-subtle border-t">
        <div x-show="raw.status === 'loading'">
          <SkeletonRows rows={4} columns={5} label="Loading all columns" />
        </div>
        <template x-if="raw.status === 'ready' && raw.snapshot.payload.length > 0">
          <div class="max-h-120 overflow-auto">
            <table class="w-full border-collapse">
              <caption class="sr-only">All columns of the latest snapshot</caption>
              <thead>
                <tr>
                  <template x-for="col in raw.columns" x-bind:key="col.key">
                    <th
                      scope="col"
                      class={thClass}
                      x-bind:class="col.kind === 'numeric' ? 'text-right' : 'text-left'"
                      x-bind:title="col.hint ? `${col.hint} (${col.key})` : col.key"
                      x-text="col.label"
                    />
                  </template>
                </tr>
              </thead>
              <tbody>
                <template x-for="(row, ri) in raw.snapshot.payload" x-bind:key="ri">
                  <tr class={trClass}>
                    <template x-for="col in raw.columns" x-bind:key="col.key">
                      <td
                        x-bind:class={`(col.kind === 'numeric' ? '${tdClass({ numeric: true })}' : col.kind === 'mono' ? '${cx(tdClass({ mono: true }), "max-w-sm truncate")}' : '${cx(tdClass(), "max-w-sm truncate")}') + (row[col.key] === null || row[col.key] === undefined ? ' text-text-muted' : '')`}
                        x-bind:title="col.kind !== 'numeric' ? rawCell(row[col.key], col.key) : null"
                        x-text="rawCell(row[col.key], col.key)"
                      />
                    </template>
                  </tr>
                </template>
              </tbody>
            </table>
          </div>
        </template>
        <p
          x-show="raw.status === 'empty' || (raw.status === 'ready' && raw.snapshot.payload.length === 0)"
          class="text-text-muted px-5 py-8 text-center text-sm"
        >
          The latest collection returned no rows for this section.
        </p>
        <p x-show="raw.status === 'error'" class="text-danger px-5 py-8 text-center text-sm">
          Couldn't load all columns. Use Refresh to try again.
        </p>
      </div>
    </section>
  );
}

/** /app/snapshots: the database dashboard. */
export function DashboardPage(props: DashboardPageProps) {
  const { user, systemStatus, databases, selected, sections, section, range, data, intervalSeconds } = props;
  if (!selected) return <NoDatabases user={user} systemStatus={systemStatus} />;

  const pillDatabases: PillDatabase[] = databases.map((d) => ({
    id: d.id,
    name: d.name,
    host: d.host,
    port: d.port,
    ...pillStatus[d.state],
  }));
  const config = { database: selected.id, section, range, data, sections, pollMs: POLL_MS };

  return (
    <AppLayout
      title="Dashboard"
      script={PAGE_SCRIPTS.dashboard}
      active="dashboard"
      user={user}
      systemStatus={systemStatus}
      pill={
        <DatabasePill
          databases={pillDatabases}
          selectedId={selected.id}
          hrefFor={(id) => `/app/snapshots?database=${encodeURIComponent(id)}&section=${section}&range=${range}`}
        />
      }
    >
      <script type="application/json" id={CONFIG_ID} dangerouslySetInnerHTML={{ __html: scriptJson(config) }} />

      <div class="flex flex-col gap-6" x-data={alpineData("dashboard", CONFIG_ID)}>
        <PageHeader
          subtitle={
            <>
              Read-only statistics for <span class="text-text-secondary">{selected.name}</span>
              {" · "}
              <span class="font-mono">{selected.databaseName}</span>
            </>
          }
        >
          <div class="flex items-center gap-3">
            <p class="text-text-muted text-xs" x-show="data && data.capturedAt">
              Updated <span x-text="updatedLabel" />
            </p>
            <Button
              variant="ghost"
              icon="refresh-cw"
              loadingWhen="fetching"
              x-on:click="refresh()"
              aria-label="Refresh dashboard"
            >
              Refresh
            </Button>
          </div>
        </PageHeader>

        <div class="flex flex-wrap items-center justify-between gap-3">
          <SegmentedControl
            label="Dashboard section"
            model="section"
            active={section}
            segments={sections.map((s) => ({ value: s.value, label: s.label }))}
          />
          <div x-show="usesRange">
            <SegmentedControl label="Time range" model="range" active={range} segments={RANGE_SEGMENTS} />
          </div>
        </div>

        <p class="text-text-secondary -mt-2 text-sm" x-text="sectionInfo.description">
          {sections.find((s) => s.value === section)?.description}
        </p>

        {/* fetch error: danger left bar + Retry; data, if any, stays visible below */}
        <div
          x-show="failed"
          x-cloak
          role="alert"
          class="border-border-subtle border-l-danger bg-surface flex items-center justify-between gap-4 rounded-xl border border-l-2 px-6 py-4"
        >
          <p class="text-text-primary text-sm">Couldn't load the dashboard.</p>
          <Button variant="ghost" size="sm" icon="refresh-cw" x-on:click="refresh()">
            Retry
          </Button>
        </div>

        <template x-if="status === 'ok' && data">
          <div class="flex flex-col gap-6">
            <StatTiles />
            <TimeCharts />
            <BarCharts />
            <SummaryTable />
            <p class="text-text-muted text-xs" x-show="data.countersSince">
              Totals count from the last statistics reset, <span x-text="countersSinceLabel" />.
            </p>
          </div>
        </template>

        <div x-show="status === 'loading'" x-cloak class="flex flex-col gap-6" aria-busy="true">
          <div class="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-4">
            {[1, 2, 3, 4].map(() => (
              <Skeleton class="h-22 rounded-xl" />
            ))}
          </div>
          <div class={card}>
            <SkeletonRows rows={5} columns={4} label="Loading dashboard" />
          </div>
        </div>

        <div x-show="status === 'empty'" x-cloak class={card}>
          <EmptyState
            icon="clock"
            title="No statistics collected yet"
            description={`Collection runs every ${intervalSeconds} seconds. Check back shortly.`}
          />
        </div>

        <div x-show="status === 'unavailable' && section === 'queries'" x-cloak class={card}>
          <EmptyState
            icon="info"
            title="Query statistics are turned off"
            description="Install the pg_stat_statements extension on this database to see which queries run most often and take the most time."
          />
        </div>

        <div x-show="status === 'unavailable' && section !== 'queries'" x-cloak class={card}>
          <EmptyState
            icon="info"
            title="Not available on this database"
            description="This PostgreSQL server doesn't report these statistics to the monitoring user."
          />
        </div>

        <div x-show="status === 'error'" x-cloak class={card}>
          <EmptyState
            icon="alert-triangle"
            title="No data to show"
            description="The dashboard couldn't be loaded. Use Retry above."
          />
        </div>

        <AllColumns />
      </div>
    </AppLayout>
  );
}
