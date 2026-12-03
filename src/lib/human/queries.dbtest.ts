// src/lib/human/queries.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { agentEvents } from "@/db/events";
import { humanDaily, humanDailyCountries, humanDailyPages, humanDailySources } from "@/db/human";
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

function daily(teamId: string, siteId: string, day: string, pageviews: number) {
  return { teamId, siteId, day, pageviews, uniques: pageviews, visits: pageviews, bounces: 0, engagedSeconds: 0 };
}

function agent(teamId: string, siteId: string, ts: Date, type: string) {
  return {
    teamId,
    siteId,
    ts,
    source: "worker" as const,
    visitId: "v",
    agent: "GPTBot",
    category: "training_crawler" as const,
    verification: "verified" as const,
    type,
    path: "/",
  };
}

test("a site with no raw human row is unseen", async () => {
  const seeded = await seedSite(db, "unseen.example");
  const panel = await humanPanel(db, seeded.site.id, { from: "2026-12-03", to: "2026-12-03" });
  assert.equal(panel.seen, false);
});

test("the previous window sums its own daily rollup", async () => {
  const seeded = await seedSite(db, "prev.example");
  await db.insert(humanDaily).values([
    daily(seeded.team.id, seeded.site.id, "2026-12-03", 2),
    daily(seeded.team.id, seeded.site.id, "2026-12-02", 5),
  ]);
  const panel = await humanPanel(db, seeded.site.id, { from: "2026-12-03", to: "2026-12-03" });
  assert.equal(panel.summary.pageviews, 2);
  assert.equal(panel.previous.pageviews, 5);
});

test("a missing day in the range is present with zeros", async () => {
  const seeded = await seedSite(db, "gap.example");
  await db.insert(humanDaily).values([
    daily(seeded.team.id, seeded.site.id, "2026-12-01", 3),
    daily(seeded.team.id, seeded.site.id, "2026-12-03", 1),
  ]);
  const panel = await humanPanel(db, seeded.site.id, { from: "2026-12-01", to: "2026-12-03" });
  assert.deepEqual(panel.days, [
    { day: "2026-12-01", humans: 3, agents: 0 },
    { day: "2026-12-02", humans: 0, agents: 0 },
    { day: "2026-12-03", humans: 1, agents: 0 },
  ]);
});

test("agent pageviews count and other types do not", async () => {
  const seeded = await seedSite(db, "agents.example");
  await db.insert(agentEvents).values([
    agent(seeded.team.id, seeded.site.id, new Date("2026-12-03T10:00:00Z"), "pageview"),
    agent(seeded.team.id, seeded.site.id, new Date("2026-12-03T11:00:00Z"), "pageview"),
    agent(seeded.team.id, seeded.site.id, new Date("2026-12-03T12:00:00Z"), "request"),
  ]);
  const panel = await humanPanel(db, seeded.site.id, { from: "2026-12-03", to: "2026-12-03" });
  assert.equal(panel.days[0].agents, 2);
});

test("pages are the top 10 and Other is last", async () => {
  const seeded = await seedSite(db, "pages.example");
  await db.insert(humanDailyPages).values([
    ...Array.from({ length: 11 }, (_, i) => ({
      teamId: seeded.team.id,
      siteId: seeded.site.id,
      day: "2026-12-03",
      path: `/p/${i}`,
      isOther: false,
      pageviews: 20 - i,
    })),
    {
      teamId: seeded.team.id,
      siteId: seeded.site.id,
      day: "2026-12-03",
      path: null,
      isOther: true,
      pageviews: 99,
    },
  ]);
  const panel = await humanPanel(db, seeded.site.id, { from: "2026-12-03", to: "2026-12-03" });
  assert.deepEqual(
    panel.pages.map((row) => row.label),
    ["/p/0", "/p/1", "/p/2", "/p/3", "/p/4", "/p/5", "/p/6", "/p/7", "/p/8", "/p/9", "Other"],
  );
  assert.equal(panel.pages[10].pageviews, 99);
  assert.equal(panel.pages.slice(0, 10).some((row) => row.label === "Other"), false);
});

test("a source with host and utm is labelled host / utm", async () => {
  const seeded = await seedSite(db, "utm.example");
  await db.insert(humanDailySources).values({
    teamId: seeded.team.id,
    siteId: seeded.site.id,
    day: "2026-12-03",
    referrerHost: "news.example",
    utmSource: "newsletter",
    isOther: false,
    pageviews: 1,
  });
  const panel = await humanPanel(db, seeded.site.id, { from: "2026-12-03", to: "2026-12-03" });
  assert.equal(panel.sources[0].label, "news.example / newsletter");
});

test("a null country rollup row is labelled Unknown", async () => {
  const seeded = await seedSite(db, "country.example");
  await db.insert(humanDailyCountries).values({
    teamId: seeded.team.id,
    siteId: seeded.site.id,
    day: "2026-12-03",
    country: null,
    pageviews: 1,
  });
  const panel = await humanPanel(db, seeded.site.id, { from: "2026-12-03", to: "2026-12-03" });
  assert.equal(panel.countries[0].label, "Unknown");
});
