// src/db/partitions.dbtest.ts
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { agentEvents } from "@/db/events";
import { ensureHumanPartitions, ensurePartitions, monthPartitions } from "@/db/partitions";
import { sites, teams } from "@/db/schema";
import { freshTestDb } from "@/test/db";

let db: Db;
let pool: Pool;
before(async () => ({ db, pool } = await freshTestDb()));
after(() => pool.end());

async function seed() {
  const id = randomUUID().replace(/-/g, "");
  const [team] = await db.insert(teams).values({ name: "t" }).returning();
  const [site] = await db
    .insert(sites)
    .values({ teamId: team.id, domain: `s${id}.com`, publicKey: `pk_${id}`, secretKeyHash: `h${id}` })
    .returning();
  return { team, site };
}

test("an event lands in this month's partition", async () => {
  const { team, site } = await seed();
  const now = new Date();
  await db.insert(agentEvents).values({
    teamId: team.id,
    siteId: site.id,
    ts: now,
    source: "worker",
    visitId: "v1",
    agent: "GPTBot",
    category: "training_crawler",
    verification: "verified",
    type: "request",
    path: "/",
  });
  const { rows } = await pool.query("SELECT tableoid::regclass::text AS part FROM agent_events WHERE site_id = $1", [site.id]);
  assert.equal(rows[0].part, monthPartitions(now)[0].name);
});

test("concurrent partition creation from several connections all succeed", async () => {
  const later = new Date(Date.UTC(2031, 0, 15));
  for (let round = 0; round < 5; round++) {
    for (const p of monthPartitions(later)) await pool.query(`DROP TABLE IF EXISTS ${p.name}`);
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => ensurePartitions(db, later)));
    const failed = results.filter((r) => r.status === "rejected");
    assert.equal(failed.length, 0, String((failed[0] as PromiseRejectedResult | undefined)?.reason?.cause ?? (failed[0] as PromiseRejectedResult | undefined)?.reason));
  }
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM pg_tables WHERE tablename = ANY($1)", [monthPartitions(later).map((p) => p.name)]);
  assert.equal(rows[0].n, 3);
});

test("an unknown category is rejected by the database", async () => {
  const { team, site } = await seed();
  await assert.rejects(
    pool.query(
      "INSERT INTO agent_events (team_id, site_id, ts, source, visit_id, agent, category, verification, type, path) VALUES ($1, $2, now(), 'worker', 'v', 'x', 'nope', 'verified', 'request', '/')",
      [team.id, site.id],
    ),
  );
});

test("ensureHumanPartitions creates this month's human_pageviews partition", async () => {
  const now = new Date();
  await ensureHumanPartitions(db, now);
  const name = monthPartitions(now, 0, "human_pageviews")[0].name;
  const { rows } = await pool.query("SELECT to_regclass($1) AS reg", [`public.${name}`]);
  assert.notEqual(rows[0].reg, null);
});
