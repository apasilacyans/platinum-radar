// src/lib/human/seen.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { freshTestDb, seedSite } from "@/test/db";
import { insertHumanPageview } from "./store";
import { hasHumanPageviewSince } from "./seen";

let db: Db;
let pool: Pool;

before(async () => {
  ({ db, pool } = await freshTestDb());
});
after(() => pool.end());

test("the install check sees a page view after the screen opened", async () => {
  const seeded = await seedSite(db, "wait.example");
  const opened = new Date("2026-12-03T10:00:00Z");
  assert.equal(await hasHumanPageviewSince(db, seeded.site.id, opened), false);
  await insertHumanPageview(db, {
    teamId: seeded.team.id,
    siteId: seeded.site.id,
    ts: new Date("2026-12-03T10:00:05Z"),
    viewId: "e".repeat(32),
    visitorHash: "h".repeat(32),
    path: "/",
    referrerHost: null,
    utmSource: null,
    utmMedium: null,
    utmCampaign: null,
    country: null,
    device: "desktop",
    browser: "chrome",
    os: "macos",
  });
  assert.equal(await hasHumanPageviewSince(db, seeded.site.id, opened), true);
  assert.equal(await hasHumanPageviewSince(db, seeded.site.id, new Date("2026-12-03T10:00:06Z")), false);
});
