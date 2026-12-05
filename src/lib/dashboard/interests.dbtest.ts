// src/lib/dashboard/interests.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { dailyAgentStats } from "@/db/agent-stats";
import { agentEvents } from "@/db/events";
import { freshTestDb, seedSite } from "@/test/db";
import { loadInterests } from "./interests";
import type { DashboardQuery } from "./range";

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

  await seedStat(main, "2026-12-04", "GPTBot", "/pricing", 2);
  // A null-path daily total is not a path.
  await seedStat(main, "2026-12-04", "GPTBot", null, 50);
  await seedStat(other, "2026-12-04", "GPTBot", "/contact", 40);

  await seedEvent(main, "pageview", "/x?q=hours", {});
  await seedEvent(main, "copy", "/x", { data: { text: "privacy policy" } });
});
after(() => pool.end());

async function seedStat(scope: Scope, day: string, agent: string, path: string | null, visits: number) {
  await db.insert(dailyAgentStats).values({
    ...scope,
    day,
    agent,
    category: "browser_agent",
    verification: "verified",
    path,
    events: visits,
    pageviews: visits,
    visits,
    maxScroll: null,
    robotsViolations: 0,
    llmsHits: 0,
  });
}

async function seedEvent(
  scope: Scope,
  type: string,
  path: string,
  raw: Record<string, unknown>,
  agent = "GPTBot",
  ts = "2026-12-04T10:00:00Z",
) {
  await db.insert(agentEvents).values({
    ...scope,
    ts: new Date(ts),
    source: "snippet",
    visitId: "v1",
    agent,
    category: "browser_agent",
    verification: "verified",
    type,
    path,
    raw,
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

test("inside retention paths, copied text and search params are counted", async () => {
  const report = await loadInterests(db, main, query(), NOW, 90);
  assert.equal(report.rawNote, "shown");
  assert.deepEqual(report.topics, [
    { topic: "pricing", count: 2 },
    { topic: "hours", count: 1 },
    { topic: "policies", count: 1 },
  ]);
});

test("outside retention only the path counts remain", async () => {
  const report = await loadInterests(db, main, query({ from: "2026-01-01" }), NOW, 90);
  assert.equal(report.rawNote, "older");
  assert.deepEqual(report.topics, [{ topic: "pricing", count: 2 }]);
});

test("the agent filter applies to paths, copies and search params", async () => {
  const report = await loadInterests(db, main, query({ agent: "ClaudeBot" }), NOW, 90);
  assert.deepEqual(report.topics, []);
});

test("every search param value counts, a path is classified once, and other sites stay invisible", async () => {
  await seedStat(main, "2026-12-03", "GPTBot", "/contact/support", 3);
  await seedEvent(main, "pageview", "/y?s=map&search=email&query=zzz&other=price#frag", {}, "GPTBot", "2026-12-03T10:00:00Z");
  await seedEvent(other, "copy", "/y", { data: { text: "shop" } }, "GPTBot", "2026-12-03T10:00:00Z");
  const report = await loadInterests(db, main, query({ from: "2026-12-03", to: "2026-12-03" }), NOW, 90);
  assert.deepEqual(report.topics, [
    { topic: "contact", count: 4 },
    { topic: "location", count: 1 },
    { topic: "other", count: 1 },
  ]);
});

test("a blank copy and an empty search value count as nothing, a non-empty copy still counts", async () => {
  await seedEvent(main, "copy", "/z", { data: { text: "" } }, "GPTBot", "2026-12-02T10:00:00Z");
  await seedEvent(main, "pageview", "/z?q=", {}, "GPTBot", "2026-12-02T10:00:00Z");
  await seedEvent(main, "copy", "/z", { data: { text: "shop" } }, "GPTBot", "2026-12-02T10:00:00Z");
  const report = await loadInterests(db, main, query({ from: "2026-12-02", to: "2026-12-02" }), NOW, 90);
  assert.deepEqual(report.topics, [{ topic: "products", count: 1 }]);
});
