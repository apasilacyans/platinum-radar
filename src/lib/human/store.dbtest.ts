// src/lib/human/store.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { freshTestDb, seedSite } from "@/test/db";
import { applyHumanLeave, insertHumanPageview } from "./store";

let db: Db;
let pool: Pool;
let siteId: string;
let teamId: string;

before(async () => {
  ({ db, pool } = await freshTestDb());
  const seeded = await seedSite(db, "example.com");
  siteId = seeded.site.id;
  teamId = seeded.team.id;
});
after(() => pool.end());

const row = (viewId: string) => ({
  teamId,
  siteId,
  ts: new Date("2026-12-03T12:00:00Z"),
  viewId,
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

test("a page view is stored once, a leave fills engaged time, and an agent leave deletes it", async () => {
  const viewId = "a".repeat(32);
  assert.equal(await insertHumanPageview(db, row(viewId)), "inserted");
  assert.equal(await insertHumanPageview(db, row(viewId)), "duplicate");
  const stored = await pool.query("SELECT engaged_seconds, visitor_hash FROM human_pageviews WHERE site_id = $1", [siteId]);
  assert.equal(stored.rows.length, 1);
  assert.equal(stored.rows[0].engaged_seconds, null);
  assert.equal(JSON.stringify(stored.rows[0]).includes("81."), false);

  assert.equal(await applyHumanLeave(db, { siteId, viewId, engagedSeconds: 12, verdict: "human" }), "updated");
  const engaged = await pool.query("SELECT engaged_seconds FROM human_pageviews WHERE view_id = $1", [viewId]);
  assert.equal(engaged.rows[0].engaged_seconds, 12);

  assert.equal(await applyHumanLeave(db, { siteId, viewId, engagedSeconds: 1, verdict: "agent" }), "deleted");
  const left = await pool.query("SELECT count(*)::int AS n FROM human_pageviews WHERE site_id = $1", [siteId]);
  assert.equal(left.rows[0].n, 0);
  assert.equal(await applyHumanLeave(db, { siteId, viewId: "b".repeat(32), engagedSeconds: 1, verdict: "human" }), "missing");
});
