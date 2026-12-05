// src/lib/share/scope.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { dailyAgentStats } from "@/db/agent-stats";
import { loadOverview } from "@/lib/dashboard/overview";
import type { DashboardQuery } from "@/lib/dashboard/range";
import { createSite } from "@/lib/sites/repo";
import { freshTestDb, seedSite } from "@/test/db";
import { createShareLink, resolveShareToken } from "./links";

let db: Db;
let pool: Pool;
before(async () => ({ db, pool } = await freshTestDb()));
after(() => pool.end());

const query: DashboardQuery = {
  from: "2026-12-04",
  to: "2026-12-04",
  agent: null,
  category: null,
  verification: null,
  visit: null,
};

async function seedRollup(scope: { teamId: string; siteId: string }, agent: string, visits: number) {
  await db.insert(dailyAgentStats).values({
    ...scope,
    day: "2026-12-04",
    agent,
    category: "training_crawler",
    verification: "verified",
    path: null,
    events: visits,
    pageviews: visits,
    visits,
    robotsViolations: 0,
    llmsHits: 0,
  });
}

// The share pages run every loader with the scope this token resolves to. A second site in the SAME
// team makes the check strict: a team-only filter would leak its row, a site filter does not.
test("a share scope sees only its own site, even for a sibling site in the same team", async () => {
  const first = await seedSite(db, "share-scope-a.example");
  const { site: second } = await createSite(db, {
    teamId: first.team.id,
    domain: "share-scope-b.example",
    robotsTxt: null,
    robotsFetchedAt: new Date(),
    llmsPaths: [],
  });
  await seedRollup({ teamId: first.team.id, siteId: first.site.id }, "GPTBot", 3);
  await seedRollup({ teamId: first.team.id, siteId: second.id }, "OtherBot", 40);

  const link = await createShareLink(db, first.team.id, first.site.id, "https://radar.example");
  const scope = await resolveShareToken(db, link.token, new Date());
  assert.deepEqual(scope, { teamId: first.team.id, siteId: first.site.id });

  const overview = await loadOverview(db, scope!, query);
  assert.deepEqual(overview.agents, [{ agent: "GPTBot", visits: 3 }]);
  assert.equal(
    overview.days.reduce((sum, d) => sum + d.categories.reduce((s, c) => s + c.visits, 0), 0),
    3,
  );
  assert.equal(overview.agents.some((a) => a.agent === "OtherBot"), false);
});
