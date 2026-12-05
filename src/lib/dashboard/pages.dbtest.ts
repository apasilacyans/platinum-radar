// src/lib/dashboard/pages.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { dailyAgentStats } from "@/db/agent-stats";
import { agentEvents } from "@/db/events";
import { freshTestDb, seedSite } from "@/test/db";
import { loadPages } from "./pages";
import type { DashboardQuery } from "./range";

type Scope = { teamId: string; siteId: string };

const NOW = new Date("2026-12-04T12:00:00Z");
const publicDns = async () => ["93.184.215.14"];

let db: Db;
let pool: Pool;
let main: Scope;
let other: Scope;

before(async () => {
  ({ db, pool } = await freshTestDb());
  const a = await seedSite(db);
  main = { teamId: a.team.id, siteId: a.site.id };
  const b = await seedSite(db, "other.example");
  other = { teamId: b.team.id, siteId: b.site.id };

  await seedStat(main, "2026-12-04", "GPTBot", { pageviews: 3, maxScroll: 50 }, "/pricing");
  await seedStat(main, "2026-12-04", "ClaudeBot", { pageviews: 1, maxScroll: 100 }, "/pricing");
  // A null-path daily total is never a page.
  await seedStat(main, "2026-12-04", "GPTBot", { pageviews: 9, maxScroll: null }, null);
  // Never scrolled: average is null.
  await seedStat(main, "2026-12-04", "GPTBot", { pageviews: 2, maxScroll: null }, "/noscroll");
  // Outside the range, but inside the last 30 days: not a page row, but known to blind spots.
  await seedStat(main, "2026-11-20", "GPTBot", { pageviews: 4, maxScroll: null }, "/earlier");
  // Zero pageviews does not make a path known.
  await seedStat(main, "2026-12-04", "GPTBot", { pageviews: 0, maxScroll: 10 }, "/scroll-only");
  // Older than 30 UTC days: not known.
  await seedStat(main, "2026-10-01", "GPTBot", { pageviews: 4, maxScroll: null }, "/ancient");
  // Another site stays invisible.
  await seedStat(other, "2026-12-04", "OtherBot", { pageviews: 99, maxScroll: 10 }, "/other-only");

  await seedClick(main, "2026-12-04T10:00:00Z", "/pricing?q=1", { selector: "a.buy", tag: "a", text: "Buy" });
  await seedClick(main, "2026-12-04T10:01:00Z", "/pricing", { selector: "a.buy", tag: "a", text: "Buy" });
  await seedClick(main, "2026-12-04T10:02:00Z", "/pricing", { selector: "button.x", tag: "button", text: "X" });
  // Not counted: wrong category, wrong type, another site.
  await seedClick(main, "2026-12-04T10:03:00Z", "/pricing", { selector: "a.nope", tag: "a", text: "N" }, "search_crawler");
  await seedClick(main, "2026-12-04T10:04:00Z", "/pricing", { selector: "a.nope2", tag: "a", text: "N" }, "browser_agent", "scroll");
  await seedClick(other, "2026-12-04T10:05:00Z", "/pricing", { selector: "a.other", tag: "a", text: "O" });
});
after(() => pool.end());

async function seedStat(
  scope: Scope,
  day: string,
  agent: string,
  values: { pageviews: number; maxScroll: number | null },
  path: string | null,
) {
  await db.insert(dailyAgentStats).values({
    ...scope,
    day,
    agent,
    category: "browser_agent",
    verification: "verified",
    path,
    events: values.pageviews,
    pageviews: values.pageviews,
    visits: 1,
    maxScroll: values.maxScroll,
    robotsViolations: 0,
    llmsHits: 0,
  });
}

async function seedClick(
  scope: Scope,
  ts: string,
  path: string,
  data: { selector: string; tag: string; text: string },
  category: "browser_agent" | "search_crawler" = "browser_agent",
  type = "click",
) {
  await db.insert(agentEvents).values({
    ...scope,
    ts: new Date(ts),
    source: "snippet",
    visitId: "v1",
    agent: "GPTBot",
    category,
    verification: "verified",
    type,
    path,
    raw: { data },
  });
}

function query(overrides: Partial<DashboardQuery> = {}): DashboardQuery {
  return {
    from: "2026-12-04",
    to: "2026-12-04",
    agent: null,
    category: null,
    verification: null,
    visit: null,
    ...overrides,
  };
}

const sitemapFetch = async () =>
  new Response(
    `<urlset><url><loc>https://example.com/pricing</loc></url><url><loc>https://example.com/earlier</loc></url>` +
      `<url><loc>https://example.com/scroll-only</loc></url><url><loc>https://example.com/ancient</loc></url>` +
      `<url><loc>https://example.com/other-only</loc></url></urlset>`,
  );

test("a path sums pageviews, lists agents by pageviews and weights the scroll average", async () => {
  const report = await loadPages(db, main, query(), NOW, 90, sitemapFetch, publicDns);
  const pricing = report.paths.find((p) => p.path === "/pricing");
  assert.equal(pricing?.pageviews, 4);
  assert.deepEqual(pricing?.agents, [
    { agent: "GPTBot", pageviews: 3 },
    { agent: "ClaudeBot", pageviews: 1 },
  ]);
  assert.equal(pricing?.moreAgents, 0);
  assert.equal(pricing?.averageScroll, 62.5);
});

test("paths sort by pageviews, a path without scroll has a null average, null paths and the range are respected", async () => {
  const report = await loadPages(db, main, query(), NOW, 90, sitemapFetch, publicDns);
  assert.deepEqual(
    report.paths.map((p) => [p.path, p.pageviews]),
    [
      ["/pricing", 4],
      ["/noscroll", 2],
      ["/scroll-only", 0],
    ],
  );
  assert.equal(report.paths.find((p) => p.path === "/noscroll")?.averageScroll, null);
  assert.equal(report.paths.find((p) => p.path === "/scroll-only")?.averageScroll, null);
});

test("agents beyond the top five are counted in moreAgents", async () => {
  for (let i = 0; i < 7; i++) await seedStat(main, "2026-12-03", `Bot${i}`, { pageviews: 1, maxScroll: null }, "/crowded");
  const report = await loadPages(db, main, query({ from: "2026-12-03", to: "2026-12-03" }), NOW, 90, sitemapFetch, publicDns);
  const crowded = report.paths.find((p) => p.path === "/crowded");
  assert.equal(crowded?.agents.length, 5);
  assert.equal(crowded?.moreAgents, 2);
  assert.deepEqual(crowded?.agents.map((a) => a.agent), ["Bot0", "Bot1", "Bot2", "Bot3", "Bot4"]);
  await db.delete(dailyAgentStats).where(eq(dailyAgentStats.day, "2026-12-03"));
});

test("clicks inside retention belong to the pathname row, grouped by selector", async () => {
  const report = await loadPages(db, main, query(), NOW, 90, sitemapFetch, publicDns);
  assert.equal(report.clicksNote, "shown");
  assert.deepEqual(report.paths.find((p) => p.path === "/pricing")?.clicks, [
    { selector: "a.buy", tag: "a", text: "Buy", count: 2 },
    { selector: "button.x", tag: "button", text: "X", count: 1 },
  ]);
  assert.deepEqual(report.paths.find((p) => p.path === "/noscroll")?.clicks, []);
});

test("a range that starts before the retention cutoff drops clicks but keeps the path row", async () => {
  const report = await loadPages(db, main, query({ from: "2026-09-04" }), NOW, 90, sitemapFetch, publicDns);
  assert.equal(report.clicksNote, "older");
  const pricing = report.paths.find((p) => p.path === "/pricing");
  assert.equal(pricing?.pageviews, 4);
  assert.deepEqual(pricing?.clicks, []);
});

test("blind spots ignore dashboard filters and use the last 30 UTC days on this site", async () => {
  const report = await loadPages(db, main, query({ agent: "ClaudeBot" }), NOW, 90, sitemapFetch, publicDns);
  assert.deepEqual(report.blind, { paths: ["/scroll-only", "/ancient", "/other-only"] });
});

test("an unreadable sitemap is reported as such", async () => {
  const report = await loadPages(db, main, query(), NOW, 90, sitemapFetch, async () => ["10.0.0.1"]);
  assert.deepEqual(report.blind, { error: "unreadable" });
});
