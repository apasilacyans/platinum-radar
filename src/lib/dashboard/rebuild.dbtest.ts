// src/lib/dashboard/rebuild.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { agentEvents } from "@/db/events";
import { freshTestDb, seedSite } from "@/test/db";
import {
  AGENT_ROLLUP_LOCK,
  catchUpAgentRollups,
  fillAgentDaysBefore,
  finalizeAgentYesterday,
  rebuildAgentDay,
} from "./rebuild";

let db: Db;
let pool: Pool;
let teamId: string;
let siteId: string;

before(async () => {
  ({ db, pool } = await freshTestDb());
  const seeded = await seedSite(db);
  teamId = seeded.team.id;
  siteId = seeded.site.id;
});
after(() => pool.end());

function event(
  team: string,
  site: string,
  ts: string,
  path: string,
  extra: Partial<typeof agentEvents.$inferInsert> = {},
): typeof agentEvents.$inferInsert {
  return {
    teamId: team,
    siteId: site,
    ts: new Date(ts),
    source: "worker",
    visitId: "visit-1",
    agent: "GPTBot",
    category: "training_crawler",
    verification: "verified",
    type: "pageview",
    path,
    ...extra,
  };
}

async function statsFor(site: string, day: string) {
  const { rows } = await pool.query(
    "SELECT * FROM daily_agent_stats WHERE site_id = $1 AND day = $2 ORDER BY path NULLS FIRST",
    [site, day],
  );
  return rows;
}

test("rebuilding a day twice keeps one total row, per-path rows, and the same counts", async () => {
  await db.insert(agentEvents).values([
    event(teamId, siteId, "2026-12-04T12:00:00Z", "/pricing"),
    event(teamId, siteId, "2026-12-04T12:00:00Z", "/docs", { type: "scroll", raw: { data: { depth: 50 } } }),
    event(teamId, siteId, "2026-12-04T12:00:00Z", "/llms.txt", { type: "request", robotsAllowed: false, isLlms: true }),
  ]);

  assert.equal(await rebuildAgentDay(db, pool, "2026-12-04"), "rebuilt");
  assert.equal(await rebuildAgentDay(db, pool, "2026-12-04"), "rebuilt");

  const rows = await statsFor(siteId, "2026-12-04");
  assert.equal(rows.length, 4);
  const total = rows.filter((r) => r.path === null);
  assert.equal(total.length, 1);
  assert.equal(total[0].visits, 1);
  assert.equal(total[0].pageviews, 1);
  assert.equal(total[0].events, 3);
  assert.equal(total[0].robots_violations, 1);
  assert.equal(total[0].llms_hits, 1);
  assert.equal(rows.filter((r) => r.path !== null).length, 3);
  const docs = rows.find((r) => r.path === "/docs");
  assert.equal(docs.max_scroll, 50);
});

test("catch-up leaves existing stats alone and fills site-days that have events and no stats", async () => {
  const second = await seedSite(db, "second.example.com");
  const third = await seedSite(db, "third.example.com");
  await pool.query(
    `INSERT INTO daily_agent_stats (team_id, site_id, day, agent, category, verification, path, events, pageviews, visits, robots_violations, llms_hits)
     VALUES ($1, $2, '2026-12-02', 'GPTBot', 'training_crawler', 'verified', NULL, 7, 7, 1, 0, 0)`,
    [second.team.id, second.site.id],
  );
  await db.insert(agentEvents).values([
    event(third.team.id, third.site.id, "2026-12-03T09:00:00Z", "/a"),
    event(third.team.id, third.site.id, "2026-12-03T09:05:00Z", "/b", { visitId: "visit-2" }),
  ]);

  await catchUpAgentRollups(db, pool, new Date("2026-12-05T01:00:00Z"));

  const kept = await statsFor(second.site.id, "2026-12-02");
  assert.equal(kept.length, 1);
  assert.equal(kept[0].pageviews, 7);
  const filled = await statsFor(third.site.id, "2026-12-03");
  assert.equal(filled.length, 3);
  assert.equal(filled.find((r) => r.path === null).visits, 2);
  // The already-rolled-up day from the first test is not touched.
  assert.equal((await statsFor(siteId, "2026-12-04")).length, 4);
});

test("rebuilding a day removes a site's stats rows when that site has no raw events that day", async () => {
  const stale = await seedSite(db, "stale.example.com");
  await pool.query(
    `INSERT INTO daily_agent_stats (team_id, site_id, day, agent, category, verification, path, events, pageviews, visits, robots_violations, llms_hits)
     VALUES ($1, $2, '2026-12-01', 'GPTBot', 'training_crawler', 'verified', NULL, 5, 5, 1, 0, 0)`,
    [stale.team.id, stale.site.id],
  );
  assert.equal((await statsFor(stale.site.id, "2026-12-01")).length, 1);

  assert.equal(await rebuildAgentDay(db, pool, "2026-12-01"), "rebuilt");

  assert.equal((await statsFor(stale.site.id, "2026-12-01")).length, 0);
});

test("a held lock makes rebuild busy and lets catch-up and finalize return quietly", async () => {
  const client = await pool.connect();
  await client.query("SELECT pg_advisory_lock($1)", [AGENT_ROLLUP_LOCK]);
  try {
    assert.equal(await rebuildAgentDay(db, pool, "2026-12-04"), "busy");
    await catchUpAgentRollups(db, pool, new Date("2026-12-05T01:00:00Z"));
    const started = Date.now();
    await finalizeAgentYesterday(db, pool, new Date("2026-12-05T01:00:00Z"));
    assert.ok(Date.now() - started >= 250);
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [AGENT_ROLLUP_LOCK]);
    client.release();
  }
  assert.equal((await statsFor(siteId, "2026-12-04")).length, 4);
});

test("filling days before a cutoff writes missing rollups and leaves an existing 7", async () => {
  const kept = await seedSite(db, "kept-fill.example.com");
  const missing = await seedSite(db, "missing-fill.example.com");
  const later = await seedSite(db, "later-fill.example.com");
  await pool.query(
    `INSERT INTO daily_agent_stats (team_id, site_id, day, agent, category, verification, path, events, pageviews, visits, robots_violations, llms_hits)
     VALUES ($1, $2, '2026-08-15', 'GPTBot', 'training_crawler', 'verified', NULL, 7, 7, 1, 0, 0)`,
    [kept.team.id, kept.site.id],
  );
  await db.insert(agentEvents).values([
    event(kept.team.id, kept.site.id, "2026-08-15T08:00:00Z", "/kept"),
    event(missing.team.id, missing.site.id, "2026-08-15T09:00:00Z", "/missing"),
    event(later.team.id, later.site.id, "2026-09-05T09:00:00Z", "/later"),
  ]);

  assert.equal(await fillAgentDaysBefore(pool, new Date("2026-09-05T00:00:00.000Z")), "filled");

  const keptRows = await statsFor(kept.site.id, "2026-08-15");
  assert.equal(keptRows.length, 1);
  assert.equal(keptRows[0].pageviews, 7);
  const filled = await statsFor(missing.site.id, "2026-08-15");
  assert.equal(filled.find((r) => r.path === null).pageviews, 1);
  assert.equal((await statsFor(later.site.id, "2026-09-05")).length, 0);
  const raw = await pool.query("SELECT path FROM agent_events WHERE site_id = ANY($1::uuid[]) ORDER BY path", [
    [kept.site.id, missing.site.id, later.site.id],
  ]);
  assert.deepEqual(raw.rows.map((r) => r.path), ["/kept", "/later", "/missing"]);
});
