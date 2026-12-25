import { collectionIntervalSeconds } from "@/modules/collector/scheduler.js";
import {
  DASHBOARD_SECTIONS,
  dashboardSection,
  RANGES,
  sectionForView,
  SECTIONS,
  type Range,
  type Section,
} from "@/modules/dashboard/service.js";
import { listDatabases } from "@/modules/databases/service.js";
import { DatabasesPage } from "@/modules/pages/DatabasesPage.js";
import { DashboardPage } from "@/modules/pages/DashboardPage.js";
import { shellProps } from "@/modules/pages/shell.js";
import type { AppEnv } from "@/types.js";
import { Hono } from "hono";

/** Server-rendered /app/* pages. Mounted after authMiddleware. */
export const pages = new Hono<AppEnv>();

pages.get("/app", (c) => c.redirect("/app/databases"));

pages.get("/app/databases", async (c) => {
  const [databases, shell] = await Promise.all([listDatabases(), shellProps(c)]);
  return c.render(
    <DatabasesPage {...shell} databases={databases} now={new Date()} openRegister={c.req.query("register") === "1"} />
  );
});

pages.get("/app/snapshots", async (c) => {
  const [databases, shell] = await Promise.all([listDatabases(), shellProps(c)]);
  const selected = databases.find((d) => d.id === c.req.query("database")) ?? databases[0];
  const requested = c.req.query("section");
  // ?view=<pg view> links from before the dashboard still open the matching section
  const section: Section = SECTIONS.includes(requested ?? "")
    ? requested!
    : (sectionForView(c.req.query("view")) ?? SECTIONS[0]);
  const rawRange = c.req.query("range") ?? "";
  const range: Range = Object.hasOwn(RANGES, rawRange) ? (rawRange as Range) : "1h";

  const data = selected ? await dashboardSection(selected.id, section, range) : null;
  return c.render(
    <DashboardPage
      {...shell}
      databases={databases}
      selected={selected}
      sections={DASHBOARD_SECTIONS}
      section={section}
      range={range}
      data={data}
      intervalSeconds={collectionIntervalSeconds}
    />
  );
});
