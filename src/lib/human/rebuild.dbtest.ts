// src/lib/human/rebuild.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { freshTestDb, seedSite } from "@/test/db";
import { insertHumanPageview } from "./store";
import { HUMAN_ROLLUP_LOCK, dropExpiredHumanPartitions, rebuildHumanDay } from "./rebuild";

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
