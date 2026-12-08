// src/lib/dashboard/retention.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { agentEvents } from "@/db/events";
import { aiReferrals } from "@/db/schema";
import { humanDaily, humanPageviews } from "@/db/human";
import { freshTestDb, seedSite } from "@/test/db";
import { AGENT_ROLLUP_LOCK } from "./rebuild";
import { AGENT_RETENTION_LOCK, deleteExpiredAgentEvents } from "./retention";

const NOW = new Date("2026-12-04T12:00:00Z");

let db: Db;
let pool: Pool;

before(async () => {
  ({ db, pool } = await freshTestDb());
});
after(() => pool.end());

function event(team: string, site: string, ts: string, path: string): typeof agentEvents.$inferInsert {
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
  };
}

async function addAgentMonth(year: number, month: number) {
  const name = `agent_events_y${year}m${String(month).padStart(2, "0")}`;
  const from = new Date(Date.UTC(year, month - 1, 1)).toISOString();
  const to = new Date(Date.UTC(year, month, 1)).toISOString();
  await pool.query(`CREATE TABLE IF NOT EXISTS ${name} PARTITION OF agent_events FOR VALUES FROM ('${from}') TO ('${to}')`);
  return name;
}

async function pageviews(site: string, day: string) {
  const { rows } = await pool.query(
    "SELECT pageviews FROM daily_agent_stats WHERE site_id = $1 AND day = $2 AND path IS NULL",
    [site, day],
  );
  return rows[0]?.pageviews as number | undefined;
}

async function paths(site: string) {
  const { rows } = await pool.query("SELECT path FROM agent_events WHERE site_id = $1 ORDER BY path", [site]);
  return rows.map((r) => r.path as string);
}

test("events before the cutoff go and the cutoff day, today, and yesterday stay", async () => {
  const site = await seedSite(db, "window.example.com");
  await addAgentMonth(2026, 9);
  await db.insert(agentEvents).values([
    event(site.team.id, site.site.id, "2026-09-04T23:00:00Z", "/old"),
    event(site.team.id, site.site.id, "2026-09-05T00:00:00Z", "/cutoff"),
    event(site.team.id, site.site.id, "2026-12-03T12:00:00Z", "/yesterday"),
    event(site.team.id, site.site.id, "2026-12-04T12:00:00Z", "/today"),
  ]);

  await deleteExpiredAgentEvents(db, pool, NOW, 90);

  assert.deepEqual(await paths(site.site.id), ["/cutoff", "/today", "/yesterday"]);
  assert.equal(await pageviews(site.site.id, "2026-09-04"), 1);
});

test("an existing rollup of 7 pageviews stays 7 and a missing site is filled", async () => {
  const kept = await seedSite(db, "kept.example.com");
  const missing = await seedSite(db, "missing.example.com");
  await addAgentMonth(2026, 8);
  await pool.query(
    `INSERT INTO daily_agent_stats (team_id, site_id, day, agent, category, verification, path, events, pageviews, visits, robots_violations, llms_hits)
     VALUES ($1, $2, '2026-08-15', 'GPTBot', 'training_crawler', 'verified', NULL, 7, 7, 1, 0, 0)`,
    [kept.team.id, kept.site.id],
  );
  await db.insert(agentEvents).values([
    event(kept.team.id, kept.site.id, "2026-08-15T08:00:00Z", "/kept"),
    event(missing.team.id, missing.site.id, "2026-08-15T09:00:00Z", "/missing"),
  ]);

  await deleteExpiredAgentEvents(db, pool, NOW, 90);

  assert.equal(await pageviews(kept.site.id, "2026-08-15"), 7);
  assert.deepEqual(await paths(kept.site.id), []);
  assert.equal(await pageviews(missing.site.id, "2026-08-15"), 1);
  assert.deepEqual(await paths(missing.site.id), []);
});

test("a failed fill keeps that site's events and the month partition", async () => {
  const kept = await seedSite(db, "fail-kept.example.com");
  const blocked = await seedSite(db, "fail-blocked.example.com");
  const month = await addAgentMonth(2026, 8);
  await pool.query(
    `INSERT INTO daily_agent_stats (team_id, site_id, day, agent, category, verification, path, events, pageviews, visits, robots_violations, llms_hits)
     VALUES ($1, $2, '2026-08-20', 'GPTBot', 'training_crawler', 'verified', NULL, 7, 7, 1, 0, 0)`,
    [kept.team.id, kept.site.id],
  );
  await db.insert(agentEvents).values([
    event(kept.team.id, kept.site.id, "2026-08-20T08:00:00Z", "/kept"),
    event(blocked.team.id, blocked.site.id, "2026-08-20T09:00:00Z", "/blocked"),
  ]);
  await pool.query(`
    CREATE OR REPLACE FUNCTION daily_agent_stats_fail() RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'forced site failure';
    END;
    $$ LANGUAGE plpgsql
  `);
  await pool.query(
    "CREATE TRIGGER daily_agent_stats_fail BEFORE INSERT ON daily_agent_stats FOR EACH ROW EXECUTE PROCEDURE daily_agent_stats_fail()",
  );
  try {
    await deleteExpiredAgentEvents(db, pool, NOW, 90);
  } finally {
    await pool.query("DROP TRIGGER IF EXISTS daily_agent_stats_fail ON daily_agent_stats");
    await pool.query("DROP FUNCTION IF EXISTS daily_agent_stats_fail()");
  }

  assert.equal(await pageviews(kept.site.id, "2026-08-20"), 7);
  assert.deepEqual(await paths(kept.site.id), []);
  assert.deepEqual(await paths(blocked.site.id), ["/blocked"]);
  const still = await pool.query("SELECT to_regclass($1) AS t", [`public.${month}`]);
  assert.equal(still.rows[0].t, month);
});

test("an empty expired partition is dropped and the default partition stays", async () => {
  const empty = await addAgentMonth(2020, 1);
  await deleteExpiredAgentEvents(db, pool, NOW, 90);
  const gone = await pool.query("SELECT to_regclass($1) AS t", [`public.${empty}`]);
  assert.equal(gone.rows[0].t, null);
  const fallback = await pool.query("SELECT to_regclass('public.agent_events_default') AS t");
  assert.equal(fallback.rows[0].t, "agent_events_default");
});

test("human rows and ai referrals from before the cutoff stay", async () => {
  const site = await seedSite(db, "others.example.com");
  await db.insert(humanPageviews).values({
    teamId: site.team.id,
    siteId: site.site.id,
    ts: new Date("2026-08-01T00:00:00Z"),
    viewId: "v".repeat(32),
    visitorHash: "h".repeat(32),
    path: "/people",
    device: "desktop",
    browser: "chrome",
    os: "windows",
  });
  await db.insert(humanDaily).values({
    teamId: site.team.id,
    siteId: site.site.id,
    day: "2026-08-01",
    pageviews: 4,
    uniques: 1,
    visits: 1,
    bounces: 0,
    engagedSeconds: 30,
  });
  await db.insert(aiReferrals).values({
    teamId: site.team.id,
    siteId: site.site.id,
    day: "2026-08-01",
    source: "chatgpt",
    landingPath: "/",
    count: 3,
  });

  await deleteExpiredAgentEvents(db, pool, NOW, 90);

  const human = await pool.query("SELECT path FROM human_pageviews WHERE site_id = $1", [site.site.id]);
  assert.equal(human.rows[0].path, "/people");
  const daily = await pool.query("SELECT pageviews FROM human_daily WHERE site_id = $1 AND day = '2026-08-01'", [site.site.id]);
  assert.equal(daily.rows[0].pageviews, 4);
  const referrals = await pool.query("SELECT count FROM ai_referrals WHERE site_id = $1 AND day = '2026-08-01'", [site.site.id]);
  assert.equal(referrals.rows[0].count, 3);
});

test("a held retention lock returns without deleting", async () => {
  const site = await seedSite(db, "busy.example.com");
  await addAgentMonth(2026, 8);
  await pool.query(
    `INSERT INTO daily_agent_stats (team_id, site_id, day, agent, category, verification, path, events, pageviews, visits, robots_violations, llms_hits)
     VALUES ($1, $2, '2026-08-10', 'GPTBot', 'training_crawler', 'verified', NULL, 7, 7, 1, 0, 0)`,
    [site.team.id, site.site.id],
  );
  await db.insert(agentEvents).values(event(site.team.id, site.site.id, "2026-08-10T08:00:00Z", "/busy"));
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [AGENT_RETENTION_LOCK]);
    await deleteExpiredAgentEvents(db, pool, NOW, 90);
    assert.deepEqual(await paths(site.site.id), ["/busy"]);
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [AGENT_RETENTION_LOCK]);
    client.release();
  }
});

test("a busy rollup lock still deletes a day that already has a row", async () => {
  const kept = await seedSite(db, "rollup-kept.example.com");
  const missing = await seedSite(db, "rollup-missing.example.com");
  await addAgentMonth(2026, 8);
  await pool.query(
    `INSERT INTO daily_agent_stats (team_id, site_id, day, agent, category, verification, path, events, pageviews, visits, robots_violations, llms_hits)
     VALUES ($1, $2, '2026-08-11', 'GPTBot', 'training_crawler', 'verified', NULL, 7, 7, 1, 0, 0)`,
    [kept.team.id, kept.site.id],
  );
  await db.insert(agentEvents).values([
    event(kept.team.id, kept.site.id, "2026-08-11T08:00:00Z", "/kept"),
    event(missing.team.id, missing.site.id, "2026-08-11T09:00:00Z", "/missing"),
  ]);
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [AGENT_ROLLUP_LOCK]);
    await deleteExpiredAgentEvents(db, pool, NOW, 90);
    assert.equal(await pageviews(kept.site.id, "2026-08-11"), 7);
    assert.deepEqual(await paths(kept.site.id), []);
    assert.deepEqual(await paths(missing.site.id), ["/missing"]);
    assert.equal(await pageviews(missing.site.id, "2026-08-11"), undefined);
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [AGENT_ROLLUP_LOCK]);
    client.release();
  }
});

test("a delete that throws leaves an empty expired partition in place", async () => {
  const site = await seedSite(db, "delete-fail.example.com");
  const empty = await addAgentMonth(2019, 6);
  await addAgentMonth(2026, 8);
  await pool.query(
    `INSERT INTO daily_agent_stats (team_id, site_id, day, agent, category, verification, path, events, pageviews, visits, robots_violations, llms_hits)
     VALUES ($1, $2, '2026-08-12', 'GPTBot', 'training_crawler', 'verified', NULL, 1, 1, 1, 0, 0)`,
    [site.team.id, site.site.id],
  );
  await db.insert(agentEvents).values(event(site.team.id, site.site.id, "2026-08-12T08:00:00Z", "/boom"));
  await pool.query(`
    CREATE OR REPLACE FUNCTION agent_events_delete_fail() RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'forced delete failure';
    END;
    $$ LANGUAGE plpgsql
  `);
  await pool.query(
    "CREATE TRIGGER agent_events_delete_fail BEFORE DELETE ON agent_events FOR EACH ROW EXECUTE PROCEDURE agent_events_delete_fail()",
  );
  try {
    await deleteExpiredAgentEvents(db, pool, NOW, 90);
    assert.fail("delete should throw");
  } catch (err) {
    assert.match(String(err), /forced delete failure/);
  } finally {
    await pool.query("DROP TRIGGER IF EXISTS agent_events_delete_fail ON agent_events");
    await pool.query("DROP FUNCTION IF EXISTS agent_events_delete_fail()");
  }
  const still = await pool.query("SELECT to_regclass($1) AS t", [`public.${empty}`]);
  assert.equal(still.rows[0].t, empty);
});
