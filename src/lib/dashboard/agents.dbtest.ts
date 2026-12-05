// src/lib/dashboard/agents.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { dailyAgentStats } from "@/db/agent-stats";
import { agentEvents } from "@/db/events";
import { freshTestDb, seedSite } from "@/test/db";
import type { DashboardQuery } from "./range";
import { loadAgentHistory, loadAgents } from "./agents";

type Scope = { teamId: string; siteId: string };

const NOW = new Date("2026-12-04T12:00:00Z");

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

  // GPTBot daily totals: one day outside the range, and two rows on the queried day.
  await seedStat(main, "2026-12-01", "GPTBot", "training_crawler", "verified", { visits: 1, pageviews: 1 });
  await seedStat(main, "2026-12-04", "GPTBot", "training_crawler", "verified", {
    visits: 2,
    pageviews: 3,
    robotsViolations: 1,
    llmsHits: 2,
  });
  await seedStat(main, "2026-12-04", "GPTBot", "training_crawler", "spoofed", { visits: 2, pageviews: 2 });
  // Path rows must not add to visits; only distinct paths with pageviews count as pages.
  await seedStat(main, "2026-12-04", "GPTBot", "training_crawler", "verified", { visits: 9, pageviews: 2 }, "/a");
  await seedStat(main, "2026-12-04", "GPTBot", "training_crawler", "verified", { visits: 9, pageviews: 1 }, "/b");
  await seedStat(main, "2026-12-04", "GPTBot", "training_crawler", "spoofed", { visits: 9, pageviews: 1 }, "/b");
  await seedStat(main, "2026-12-04", "GPTBot", "training_crawler", "verified", { visits: 9, pageviews: 0 }, "/scroll-only");
  // A path row outside the range is not a page in the range.
  await seedStat(main, "2026-12-01", "GPTBot", "training_crawler", "verified", { visits: 1, pageviews: 1 }, "/old");

  // ClaudeBot: fewer visits, so it sorts after GPTBot. AnthropicBot ties with it and sorts first by name.
  await seedStat(main, "2026-12-04", "ClaudeBot", "search_crawler", "unverified", { visits: 1, pageviews: 1 });
  await seedStat(main, "2026-12-04", "AnthropicBot", "search_crawler", "verified", { visits: 1, pageviews: 1 });
  // An agent with no visits in the range must not be listed.
  await seedStat(main, "2026-11-01", "OldBot", "training_crawler", "verified", { visits: 5, pageviews: 5 });

  // Another site must stay invisible.
  await seedStat(other, "2026-12-04", "GPTBot", "training_crawler", "verified", { visits: 40, pageviews: 40 });
  await seedStat(other, "2026-12-04", "OtherBot", "training_crawler", "verified", { visits: 7, pageviews: 7 });

  // Raw events: two rows share a visit id, one has another id and is older.
  await seedEvent(main, "visit-new", "2026-12-04T10:00:00Z", "GPTBot");
  await seedEvent(main, "visit-new", "2026-12-04T11:00:00Z", "GPTBot", "scroll");
  await seedEvent(main, "visit-old", "2026-12-04T09:00:00Z", "GPTBot");
  // Excluded by agent, by day, and by site.
  await seedEvent(main, "visit-claude", "2026-12-04T12:30:00Z", "ClaudeBot");
  await seedEvent(main, "visit-yesterday", "2026-12-03T23:59:59Z", "GPTBot");
  await seedEvent(main, "visit-tomorrow", "2026-12-05T00:00:00Z", "GPTBot");
  await seedEvent(other, "visit-other-site", "2026-12-04T13:00:00Z", "GPTBot");
});
after(() => pool.end());

async function seedStat(
  scope: Scope,
  day: string,
  agent: string,
  category: string,
  verification: string,
  values: { visits: number; pageviews: number; robotsViolations?: number; llmsHits?: number },
  path: string | null = null,
) {
  await db.insert(dailyAgentStats).values({
    ...scope,
    day,
    agent,
    category,
    verification,
    path,
    events: values.visits,
    pageviews: values.pageviews,
    visits: values.visits,
    robotsViolations: values.robotsViolations ?? 0,
    llmsHits: values.llmsHits ?? 0,
  });
}

async function seedEvent(scope: Scope, visitId: string, ts: string, agent: string, type = "pageview") {
  await db.insert(agentEvents).values({
    ...scope,
    ts: new Date(ts),
    source: "worker",
    visitId,
    agent,
    category: "training_crawler",
    verification: "verified",
    type,
    path: "/",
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

test("an agent row sums the range from daily totals and spans every day for first and last seen", async () => {
  const rows = await loadAgents(db, main, query());
  const gpt = rows.find((r) => r.agent === "GPTBot");
  assert.deepEqual(gpt, {
    agent: "GPTBot",
    visits: 4,
    pages: 2,
    firstSeen: "2026-12-01",
    lastSeen: "2026-12-04",
    verifiedPercent: 50,
    robotsViolations: 1,
    llmsHits: 2,
  });
});

test("agents sort by visits descending then name, and agents without visits in the range are omitted", async () => {
  const rows = await loadAgents(db, main, query());
  assert.deepEqual(
    rows.map((r) => [r.agent, r.visits]),
    [
      ["GPTBot", 4],
      ["AnthropicBot", 1],
      ["ClaudeBot", 1],
    ],
  );
});

test("first and last seen come from the whole history, not the range", async () => {
  const rows = await loadAgents(db, main, query({ from: "2026-11-01", to: "2026-11-30" }));
  assert.deepEqual(rows, [
    {
      agent: "OldBot",
      visits: 5,
      pages: 0,
      firstSeen: "2026-11-01",
      lastSeen: "2026-11-01",
      verifiedPercent: 100,
      robotsViolations: 0,
      llmsHits: 0,
    },
  ]);
});

test("filters narrow the range metrics but not first and last seen", async () => {
  const rows = await loadAgents(db, main, query({ verification: "spoofed" }));
  assert.deepEqual(rows, [
    {
      agent: "GPTBot",
      visits: 2,
      pages: 1,
      firstSeen: "2026-12-01",
      lastSeen: "2026-12-04",
      verifiedPercent: 0,
      robotsViolations: 0,
      llmsHits: 0,
    },
  ]);
  assert.deepEqual((await loadAgents(db, main, query({ agent: "ClaudeBot" }))).map((r) => r.agent), ["ClaudeBot"]);
  assert.deepEqual(await loadAgents(db, main, query({ category: "user_fetcher" })), []);
});

test("another site's agents are not listed", async () => {
  const rows = await loadAgents(db, main, query());
  assert.equal(rows.some((r) => r.agent === "OtherBot"), false);
});

test("history inside retention lists distinct visit ids, newest activity first", async () => {
  const history = await loadAgentHistory(db, main, "GPTBot", query(), NOW, 90);
  assert.deepEqual(history, {
    kind: "visits",
    visits: [
      { visitId: "visit-new", startedAt: new Date("2026-12-04T10:00:00Z") },
      { visitId: "visit-old", startedAt: new Date("2026-12-04T09:00:00Z") },
    ],
  });
});

test("history outside retention returns daily totals and no visit ids", async () => {
  const history = await loadAgentHistory(db, main, "GPTBot", query({ from: "2026-09-04" }), NOW, 90);
  assert.equal(history.kind, "days");
  assert.equal(JSON.stringify(history).includes("visit-"), false);
  assert.deepEqual(history, {
    kind: "days",
    days: [
      { day: "2026-12-04", visits: 4, pageviews: 5 },
      { day: "2026-12-01", visits: 1, pageviews: 1 },
    ],
  });
});
