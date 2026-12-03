// src/lib/startup.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import { createDb, type Db } from "@/db";
import { monthPartitions } from "@/db/partitions";
import { agentIpRanges } from "@/db/schema";
import { startup } from "./startup";

let db: Db;
let pool: Pool;

before(async () => {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL is not set (see .env.test)");
  ({ db, pool } = createDb(url));
  await pool.query("DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
});
after(() => pool.end());

function spies(refresh: () => Promise<{ updated: string[]; failed: string[] }>) {
  const calls = { asn: [] as string[], refresh: 0 };
  return {
    calls,
    loadAsn: async (dir: string) => {
      calls.asn.push(dir);
    },
    refreshRanges: async () => {
      calls.refresh++;
      return refresh();
    },
  };
}

test("startup migrates an empty database, creates partitions and survives a failed IP refresh", async () => {
  const s = spies(() => Promise.reject(new Error("network down")));
  await startup({ database: db, pool, dataDir: "/tmp/radar-asn", loadAsn: s.loadAsn, refreshRanges: s.refreshRanges });

  const tables = await pool.query("SELECT to_regclass('public.agent_ip_ranges') AS t");
  assert.equal(tables.rows[0].t, "agent_ip_ranges");
  for (const p of monthPartitions(new Date())) {
    const r = await pool.query("SELECT to_regclass($1) AS t", [`public.${p.name}`]);
    assert.equal(r.rows[0].t, p.name);
  }
  assert.deepEqual(s.calls.asn, ["/tmp/radar-asn"]);
  assert.equal(s.calls.refresh, 1, "empty range table triggers a refresh");
  await new Promise((r) => setImmediate(r));
});

test("startup skips the IP refresh when ranges are already stored, and is safe to rerun", async () => {
  await db.insert(agentIpRanges).values({ agent: "GPTBot", cidr: "20.171.206.0/24", fetchedAt: new Date() });
  const s = spies(async () => ({ updated: [], failed: [] }));
  await startup({ database: db, pool, dataDir: "/tmp/radar-asn", loadAsn: s.loadAsn, refreshRanges: s.refreshRanges });
  assert.equal(s.calls.refresh, 0);
});

test("startup rejects when migrations cannot run", async () => {
  const broken = createDb("postgres://radar:wrong@127.0.0.1:1/none");
  const s = spies(async () => ({ updated: [], failed: [] }));
  await assert.rejects(
    startup({ database: broken.db, pool: broken.pool, dataDir: "/tmp/radar-asn", loadAsn: s.loadAsn, refreshRanges: s.refreshRanges }),
  );
  await broken.pool.end();
});
