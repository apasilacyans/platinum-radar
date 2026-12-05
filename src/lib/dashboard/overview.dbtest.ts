// src/lib/dashboard/overview.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { dailyAgentStats } from "@/db/agent-stats";
import { aiReferrals } from "@/db/schema";
import { freshTestDb, seedSite } from "@/test/db";
import type { DashboardQuery } from "./range";
import { loadOverview } from "./overview";

type Scope = { teamId: string; siteId: string };

let db: Db;
let pool: Pool;
let main: Scope;
let other: Scope;
let filtered: Scope;

before(async () => {
  ({ db, pool } = await freshTestDb());
  const a = await seedSite(db);
  main = { teamId: a.team.id, siteId: a.site.id };
  const b = await seedSite(db, "other.example");
  other = { teamId: b.team.id, siteId: b.site.id };
  const c = await seedSite(db, "filtered.example");
  filtered = { teamId: c.team.id, siteId: c.site.id };

  // Main site, 2026-12-04: GPTBot has verified 2 + spoofed 1 training visits.
  await seedStat(main, "2026-12-04", "GPTBot", "training_crawler", "verified", 2);
  await seedStat(main, "2026-12-04", "GPTBot", "training_crawler", "spoofed", 1);
  // GPTBot was seen earlier, so it is not a newcomer.
  await seedStat(main, "2026-11-01", "GPTBot", "training_crawler", "verified", 1);
  // ClaudeBot first appears on 2026-12-04 only.
  await seedStat(main, "2026-12-04", "ClaudeBot", "search_crawler", "unverified", 1);
  // Path rows must never count toward days, agents, verification or newcomers.
  await seedStat(main, "2026-12-04", "GPTBot", "training_crawler", "verified", 50, "/a");
  await seedStat(main, "2026-12-02", "PathOnlyBot", "training_crawler", "verified", 9, "/b");
  // Another site must stay invisible.
  await seedStat(other, "2026-12-04", "OtherBot", "training_crawler", "verified", 7);

  await db.insert(aiReferrals).values([
    { ...main, day: "2026-12-04", source: "chatgpt", landingPath: "/", count: 3 },
    { ...main, day: "2026-12-04", source: "chatgpt", landingPath: "/docs", count: 1 },
    { ...main, day: "2026-12-03", source: "perplexity", landingPath: "/", count: 5 },
    { ...other, day: "2026-12-04", source: "chatgpt", landingPath: "/", count: 99 },
  ]);

  // A site whose only agent is a training crawler, for the category-filter case.
  await seedStat(filtered, "2026-12-04", "ClaudeBot", "training_crawler", "verified", 2);
});
after(() => pool.end());

async function seedStat(
  scope: Scope,
  day: string,
  agent: string,
  category: string,
  verification: string,
  visits: number,
  path: string | null = null,
) {
  await db.insert(dailyAgentStats).values({
    ...scope,
    day,
    agent,
    category,
    verification,
    path,
    events: visits,
    pageviews: visits,
    visits,
    robotsViolations: 0,
    llmsHits: 0,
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

test("one day sums verified and spoofed, ranks agents, and lists only the new agent", async () => {
  const overview = await loadOverview(db, main, query());
  assert.deepEqual(overview.days, [
    {
      day: "2026-12-04",
      categories: [
        { category: "training_crawler", visits: 3 },
        { category: "search_crawler", visits: 1 },
      ],
    },
  ]);
  assert.deepEqual(overview.agents, [
    { agent: "GPTBot", visits: 3 },
    { agent: "ClaudeBot", visits: 1 },
  ]);
  assert.deepEqual(overview.verification, [
    { verification: "verified", visits: 2 },
    { verification: "spoofed", visits: 1 },
    { verification: "unverified", visits: 1 },
  ]);
  assert.deepEqual(overview.newcomers, ["ClaudeBot"]);
  assert.deepEqual(overview.referrals, [{ source: "chatgpt", count: 4 }]);
});

test("a category filter empties the day but the agent is still a newcomer", async () => {
  const overview = await loadOverview(db, filtered, query({ category: "search_crawler" }));
  assert.deepEqual(overview.days, [{ day: "2026-12-04", categories: [] }]);
  assert.deepEqual(overview.agents, []);
  assert.deepEqual(overview.verification, []);
  assert.deepEqual(overview.newcomers, ["ClaudeBot"]);
});

test("every day in the range is present, empty days have no categories, and referrals span the range", async () => {
  const overview = await loadOverview(db, main, query({ from: "2026-12-02", to: "2026-12-04" }));
  assert.deepEqual(
    overview.days.map((d) => d.day),
    ["2026-12-02", "2026-12-03", "2026-12-04"],
  );
  assert.deepEqual(overview.days[0].categories, []);
  assert.deepEqual(overview.days[1].categories, []);
  assert.deepEqual(overview.referrals, [
    { source: "perplexity", count: 5 },
    { source: "chatgpt", count: 4 },
  ]);
  assert.equal(overview.newcomers.includes("PathOnlyBot"), false);
});

test("the agent filter narrows totals and newcomers, but not referrals", async () => {
  const overview = await loadOverview(db, main, query({ agent: "GPTBot" }));
  assert.deepEqual(overview.agents, [{ agent: "GPTBot", visits: 3 }]);
  assert.deepEqual(overview.days[0].categories, [{ category: "training_crawler", visits: 3 }]);
  assert.deepEqual(overview.newcomers, []);
  assert.deepEqual(overview.referrals, [{ source: "chatgpt", count: 4 }]);
});

test("a verification filter narrows totals but newcomers ignore it", async () => {
  const overview = await loadOverview(db, main, query({ verification: "spoofed" }));
  assert.deepEqual(overview.agents, [{ agent: "GPTBot", visits: 1 }]);
  assert.deepEqual(overview.verification, [{ verification: "spoofed", visits: 1 }]);
  assert.deepEqual(overview.newcomers, ["ClaudeBot"]);
});
