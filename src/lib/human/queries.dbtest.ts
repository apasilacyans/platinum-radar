// src/lib/human/queries.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { freshTestDb, seedSite } from "@/test/db";
import { rebuildHumanDay } from "./rebuild";
import { insertHumanPageview } from "./store";
import { humanPanel, lastDays, previousWindow } from "./queries";

test("the previous window is the equal period before the range", () => {
  assert.deepEqual(lastDays(new Date("2026-12-03T15:00:00Z"), 7), { from: "2026-11-27", to: "2026-12-03" });
  assert.deepEqual(previousWindow({ from: "2026-11-27", to: "2026-12-03" }), { from: "2026-11-20", to: "2026-11-26" });
});

let db: Db;
let pool: Pool;

before(async () => {
  ({ db, pool } = await freshTestDb());
});
after(() => pool.end());

test("the panel sums the rollup and reports the first raw visit", async () => {
  const seeded = await seedSite(db, "panel.example");
  await insertHumanPageview(db, {
    teamId: seeded.team.id,
    siteId: seeded.site.id,
    ts: new Date("2026-12-03T10:00:00Z"),
    viewId: "d".repeat(32),
    visitorHash: "h".repeat(32),
    path: "/pricing",
    referrerHost: null,
    utmSource: null,
    utmMedium: null,
    utmCampaign: null,
    country: "DE",
    device: "desktop",
    browser: "chrome",
    os: "windows",
  });
  await rebuildHumanDay(db, pool, "2026-12-03");
  const panel = await humanPanel(db, seeded.site.id, { from: "2026-12-03", to: "2026-12-03" });
  assert.equal(panel.seen, true);
  assert.equal(panel.summary.pageviews, 1);
  assert.equal(panel.summary.uniques, 1);
  assert.equal(panel.previous.pageviews, 0);
  assert.equal(panel.sources[0].label, "Direct");
  assert.equal(panel.days[0].humans, 1);
  assert.equal(panel.days[0].agents, 0);
});
