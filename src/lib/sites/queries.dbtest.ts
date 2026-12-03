// src/lib/sites/queries.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { agentEvents } from "@/db/events";
import { aiReferrals } from "@/db/schema";
import { freshTestDb, seedSite } from "@/test/db";
import { daysAgo, eventCountsSince, recentEvents, referralTotals } from "./queries";

let db: Db;
let pool: Pool;
before(async () => ({ db, pool } = await freshTestDb()));
after(() => pool.end());

const event = (teamId: string, siteId: string, minutesAgo: number, path: string) => ({
  teamId,
  siteId,
  ts: new Date(Date.now() - minutesAgo * 60_000),
  source: "worker" as const,
  visitId: "v",
  agent: "GPTBot",
  category: "training_crawler" as const,
  verification: "verified" as const,
  type: "request",
  path,
});

test("daysAgo steps back whole days from now", () => {
  assert.equal(daysAgo(7, Date.parse("2026-12-02T10:00:00Z")).toISOString(), "2026-11-25T10:00:00.000Z");
});

test("recent events are newest first, limited, and scoped to the site", async () => {
  const a = await seedSite(db, "a.example");
  const b = await seedSite(db, "b.example");
  await db.insert(agentEvents).values([event(a.team.id, a.site.id, 5, "/old"), event(a.team.id, a.site.id, 1, "/new"), event(b.team.id, b.site.id, 1, "/other")]);
  const rows = await recentEvents(db, a.site.id, 1);
  assert.deepEqual(rows.map((r) => r.path), ["/new"]);
  const counts = await eventCountsSince(db, a.team.id, new Date(Date.now() - 3_600_000));
  assert.equal(counts.get(a.site.id), 2);
  assert.equal(counts.get(b.site.id), undefined);
});

test("referral totals add up per source since a day", async () => {
  const { team, site } = await seedSite(db, "ref.example");
  await db.insert(aiReferrals).values([
    { teamId: team.id, siteId: site.id, day: "2026-12-01", source: "chatgpt", landingPath: "/", count: 3 },
    { teamId: team.id, siteId: site.id, day: "2026-12-02", source: "chatgpt", landingPath: "/menu", count: 2 },
    { teamId: team.id, siteId: site.id, day: "2026-12-02", source: "claude", landingPath: "/", count: 1 },
    { teamId: team.id, siteId: site.id, day: "2026-11-01", source: "claude", landingPath: "/", count: 9 },
  ]);
  assert.deepEqual(await referralTotals(db, site.id, "2026-11-26"), [
    { source: "chatgpt", visits: 5 },
    { source: "claude", visits: 1 },
  ]);
});
