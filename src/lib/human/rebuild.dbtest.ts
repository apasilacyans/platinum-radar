// src/lib/human/rebuild.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { HUMAN_RAW_DAYS, partitionUpperBound } from "@/db/partitions";
import { freshTestDb, seedSite } from "@/test/db";
import {
  HUMAN_ROLLUP_LOCK,
  catchUpHumanRollups,
  dropExpiredHumanPartitions,
  finalizeHumanYesterday,
  rebuildHumanDay,
} from "./rebuild";
import { insertHumanPageview } from "./store";

let db: Db;
let pool: Pool;
let siteId: string;
let teamId: string;

before(async () => {
  ({ db, pool } = await freshTestDb());
  const seeded = await seedSite(db);
  siteId = seeded.site.id;
  teamId = seeded.team.id;
});
after(() => pool.end());

function pageview(ts: Date, viewId: string) {
  return {
    teamId,
    siteId,
    ts,
    viewId: viewId.padEnd(32, "x"),
    visitorHash: "h".repeat(32),
    path: "/",
    referrerHost: null,
    utmSource: null,
    utmMedium: null,
    utmCampaign: null,
    country: "DE",
    device: "desktop",
    browser: "chrome",
    os: "windows",
  };
}

async function addMonthPartition(year: number, month: number) {
  const name = `human_pageviews_y${year}m${String(month).padStart(2, "0")}`;
  const from = new Date(Date.UTC(year, month - 1, 1)).toISOString();
  const to = new Date(Date.UTC(year, month, 1)).toISOString();
  await pool.query(`CREATE TABLE ${name} PARTITION OF human_pageviews FOR VALUES FROM ('${from}') TO ('${to}')`);
  return name;
}

async function dailyPageviews(day: string) {
  const { rows } = await pool.query("SELECT pageviews FROM human_daily WHERE site_id = $1 AND day = $2", [siteId, day]);
  return rows[0]?.pageviews as number | undefined;
}

test("rebuilding a day twice keeps the total, and a held lock does nothing", async () => {
  for (let i = 0; i < 2; i++) {
    await insertHumanPageview(db, {
      teamId,
      siteId,
      ts: new Date(`2026-12-03T10:0${i}:00Z`),
      viewId: `${i}`.padEnd(32, "a"),
      visitorHash: "h".repeat(32),
      path: "/",
      referrerHost: null,
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
      country: "DE",
      device: "desktop",
      browser: "chrome",
      os: "windows",
    });
  }
  assert.equal(await rebuildHumanDay(db, pool, "2026-12-03"), "rebuilt");
  assert.equal(await rebuildHumanDay(db, pool, "2026-12-03"), "rebuilt");
  const daily = await pool.query("SELECT pageviews, visits FROM human_daily WHERE site_id = $1", [siteId]);
  assert.equal(daily.rows.length, 1);
  assert.equal(daily.rows[0].pageviews, 2);
  assert.equal(daily.rows[0].visits, 1);

  const client = await pool.connect();
  await client.query("SELECT pg_advisory_lock($1)", [HUMAN_ROLLUP_LOCK]);
  try {
    assert.equal(await rebuildHumanDay(db, pool, "2026-12-03"), "busy");
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [HUMAN_ROLLUP_LOCK]);
    client.release();
  }
  const still = await pool.query("SELECT pageviews FROM human_daily WHERE site_id = $1", [siteId]);
  assert.equal(still.rows[0].pageviews, 2);
});

test("a partition whose upper bound is 60 days old is dropped and yesterday's rollup remains", async () => {
  await pool.query(
    "CREATE TABLE human_pageviews_y2020m01 PARTITION OF human_pageviews FOR VALUES FROM ('2020-01-01T00:00:00Z') TO ('2020-02-01T00:00:00Z')",
  );
  const dropped = await dropExpiredHumanPartitions(db, new Date("2026-12-03T00:30:00Z"));
  assert.equal(dropped.includes("human_pageviews_y2020m01"), true);
  const gone = await pool.query("SELECT to_regclass('public.human_pageviews_y2020m01') AS t");
  assert.equal(gone.rows[0].t, null);
  const daily = await pool.query("SELECT pageviews FROM human_daily WHERE site_id = $1", [siteId]);
  assert.equal(daily.rows[0].pageviews, 2);
});

test("a human_daily row for a day with no raw hits survives rebuild", async () => {
  await pool.query(
    `INSERT INTO human_daily (team_id, site_id, day, pageviews, uniques, visits, bounces, engaged_seconds)
     VALUES ($1, $2, '2026-08-01', 9, 3, 2, 1, 40)`,
    [teamId, siteId],
  );
  await pool.query(
    `INSERT INTO human_daily_pages (team_id, site_id, day, path, is_other, pageviews)
     VALUES ($1, $2, '2026-08-01', '/kept', false, 9)`,
    [teamId, siteId],
  );
  assert.equal(await rebuildHumanDay(db, pool, "2026-08-01"), "rebuilt");
  assert.equal(await dailyPageviews("2026-08-01"), 9);
  const pages = await pool.query("SELECT path FROM human_daily_pages WHERE site_id = $1 AND day = '2026-08-01'", [siteId]);
  assert.equal(pages.rows[0].path, "/kept");
});

test("rebuild throws when every selected site fails", async () => {
  await insertHumanPageview(db, pageview(new Date("2026-09-01T08:00:00Z"), "fail-all"));
  await pool.query(`
    CREATE FUNCTION human_daily_fail() RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'forced site failure';
    END;
    $$ LANGUAGE plpgsql
  `);
  await pool.query(
    "CREATE TRIGGER human_daily_fail BEFORE INSERT ON human_daily FOR EACH ROW EXECUTE PROCEDURE human_daily_fail()",
  );
  try {
    await assert.rejects(() => rebuildHumanDay(db, pool, "2026-09-01"));
  } finally {
    await pool.query("DROP TRIGGER IF EXISTS human_daily_fail ON human_daily");
    await pool.query("DROP FUNCTION IF EXISTS human_daily_fail()");
  }
});

test("catch-up rebuilds today and a gap day, and leaves a day that already has a total", async () => {
  await insertHumanPageview(db, pageview(new Date("2026-12-17T10:00:00Z"), "rolled-1"));
  assert.equal(await rebuildHumanDay(db, pool, "2026-12-17"), "rebuilt");
  await insertHumanPageview(db, pageview(new Date("2026-12-17T11:00:00Z"), "rolled-2"));
  await insertHumanPageview(db, pageview(new Date("2026-12-18T10:00:00Z"), "gap-1"));
  await insertHumanPageview(db, pageview(new Date("2026-12-20T09:00:00Z"), "today-1"));
  await insertHumanPageview(db, pageview(new Date("2026-12-20T09:01:00Z"), "today-2"));
  await catchUpHumanRollups(db, pool, new Date("2026-12-20T12:00:00Z"));
  assert.equal(await dailyPageviews("2026-12-17"), 1);
  assert.equal(await dailyPageviews("2026-12-18"), 1);
  assert.equal(await dailyPageviews("2026-12-20"), 2);
});

test("finalize rebuilds yesterday and drops an expired partition when the lock is free", async () => {
  await insertHumanPageview(db, pageview(new Date("2026-12-21T10:00:00Z"), "yest-1"));
  const expired = await addMonthPartition(2015, 1);
  await finalizeHumanYesterday(db, pool, new Date("2026-12-22T00:30:00Z"));
  assert.equal(await dailyPageviews("2026-12-21"), 1);
  const gone = await pool.query("SELECT to_regclass($1) AS t", [`public.${expired}`]);
  assert.equal(gone.rows[0].t, null);
});

test("finalize skips the drop when the lock stays busy", async () => {
  const expired = await addMonthPartition(2014, 1);
  const client = await pool.connect();
  await client.query("SELECT pg_advisory_lock($1)", [HUMAN_ROLLUP_LOCK]);
  try {
    await finalizeHumanYesterday(db, pool, new Date("2026-12-22T00:30:00Z"));
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [HUMAN_ROLLUP_LOCK]);
    client.release();
  }
  const still = await pool.query("SELECT to_regclass($1) AS t", [`public.${expired}`]);
  assert.notEqual(still.rows[0].t, null);
  await pool.query(`DROP TABLE ${expired}`);
});

test("a partition newer than 60 days is kept, one at or past 60 days is dropped, and the default stays", async () => {
  const exactName = "human_pageviews_y2019m03";
  const keptName = "human_pageviews_y2019m04";
  const olderName = "human_pageviews_y2019m02";
  const exactBound = partitionUpperBound(exactName);
  assert.ok(exactBound);
  const cutoffMs = HUMAN_RAW_DAYS * 86_400_000;
  const now = new Date(exactBound.getTime() + cutoffMs);
  assert.equal(now.getTime() - exactBound.getTime(), cutoffMs);
  const keptBound = partitionUpperBound(keptName);
  assert.ok(keptBound);
  assert.equal(keptBound.getTime() > now.getTime() - cutoffMs, true);
  const olderBound = partitionUpperBound(olderName);
  assert.ok(olderBound);
  assert.equal(olderBound.getTime() < now.getTime() - cutoffMs, true);

  await addMonthPartition(2019, 2);
  await addMonthPartition(2019, 3);
  await addMonthPartition(2019, 4);
  const dropped = await dropExpiredHumanPartitions(db, now);
  assert.equal(dropped.includes(exactName), true);
  assert.equal(dropped.includes(olderName), true);
  assert.equal(dropped.includes(keptName), false);
  const kept = await pool.query("SELECT to_regclass($1) AS t", [`public.${keptName}`]);
  assert.notEqual(kept.rows[0].t, null);
  const def = await pool.query("SELECT to_regclass('public.human_pageviews_default') AS t");
  assert.notEqual(def.rows[0].t, null);
  await pool.query(`DROP TABLE ${keptName}`);
});
