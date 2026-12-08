// src/lib/startup.dbtest.ts
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import { createDb, type Db } from "@/db";
import { monthPartitions } from "@/db/partitions";
import { agentIpRanges } from "@/db/schema";
import { AGENTS } from "@/lib/agent-detect/registry";
import { msUntilNextHourMinute, msUntilUtc } from "./human/schedule";
import { IP_RETRY_MS, startup } from "./startup";

let db: Db;
let pool: Pool;

before(async () => {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL is not set (see .env.test)");
  ({ db, pool } = createDb(url));
  await pool.query("DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
});
after(() => pool.end());

const listAgents = AGENTS.filter((a) => a.ipListUrls.length > 0).map((a) => a.name);
const settle = () => new Promise((r) => setImmediate(r));
const SLACK_MS = 1000;

function assertHumanDelays(scheduled: { ms: number }[], now: Date) {
  const delays = scheduled.map((s) => s.ms);
  assert.ok(delays.includes(0), `catch-up at 0 ms, got ${delays.join(",")}`);
  const hourly = msUntilNextHourMinute(now, 5);
  const daily = msUntilUtc(now, 0, 20);
  assert.ok(
    delays.some((d) => d !== 0 && Math.abs(d - hourly) <= SLACK_MS),
    `hourly delay near ${hourly}, got ${delays.join(",")}`,
  );
  assert.ok(
    delays.some((d) => d !== 0 && Math.abs(d - daily) <= SLACK_MS),
    `daily delay near ${daily}, got ${delays.join(",")}`,
  );
}

function assertAgentDelays(scheduled: { ms: number }[], now: Date) {
  const delays = scheduled.map((s) => s.ms);
  assert.equal(delays.filter((d) => d === 0).length, 2, `second catch-up at 0 ms, got ${delays.join(",")}`);
  const hourly = msUntilNextHourMinute(now, 5);
  const daily = msUntilUtc(now, 0, 15);
  assert.ok(
    delays.filter((d) => d !== 0 && Math.abs(d - hourly) <= SLACK_MS).length >= 2,
    `second hourly delay near ${hourly}, got ${delays.join(",")}`,
  );
  assert.ok(
    delays.some((d) => d !== 0 && Math.abs(d - daily) <= SLACK_MS),
    `agent daily delay near ${daily}, got ${delays.join(",")}`,
  );
}

function assertRetentionDelay(scheduled: { ms: number }[], now: Date) {
  const daily = msUntilUtc(now, 1, 0);
  assert.ok(
    scheduled.some((s) => Math.abs(s.ms - daily) <= SLACK_MS),
    `retention delay near ${daily}, got ${scheduled.map((s) => s.ms).join(",")}`,
  );
}

type Outcome = { updated: string[]; failed: string[] } | Error;

function fakes(outcomes: Outcome[]) {
  const calls = { asn: [] as string[], refresh: 0, scheduled: [] as { fn: () => void; ms: number }[] };
  return {
    calls,
    deps: {
      database: db,
      pool,
      dataDir: "/tmp/radar-asn",
      loadAsn: async (dir: string) => {
        calls.asn.push(dir);
      },
      refreshRanges: async () => {
        const o = outcomes[calls.refresh++] ?? { updated: [], failed: [] };
        if (o instanceof Error) throw o;
        return o;
      },
      schedule: (fn: () => void, ms: number) => {
        calls.scheduled.push({ fn, ms });
      },
      retain: async () => {},
    },
  };
}

async function storeRangesFor(agents: string[]) {
  await db.delete(agentIpRanges);
  if (agents.length === 0) return;
  await db.insert(agentIpRanges).values(agents.map((agent) => ({ agent, cidr: "20.171.206.0/24", fetchedAt: new Date() })));
}

beforeEach(async () => {
  // The first test migrates an empty schema; later tests reuse it.
  const exists = await pool.query("SELECT to_regclass('public.agent_ip_ranges') AS t");
  if (exists.rows[0].t) await storeRangesFor([]);
});

test("startup migrates an empty database, creates partitions and survives a failed IP refresh", async () => {
  const f = fakes([new Error("network down")]);
  const now = new Date();
  await startup(f.deps);
  await settle();

  const tables = await pool.query("SELECT to_regclass('public.agent_ip_ranges') AS t");
  assert.equal(tables.rows[0].t, "agent_ip_ranges");
  for (const p of monthPartitions(new Date())) {
    const r = await pool.query("SELECT to_regclass($1) AS t", [`public.${p.name}`]);
    assert.equal(r.rows[0].t, p.name);
  }
  assert.deepEqual(f.calls.asn, ["/tmp/radar-asn"]);
  assert.equal(f.calls.refresh, 1, "empty range table triggers a refresh");
  assert.ok(
    f.calls.scheduled.some((s) => s.ms === IP_RETRY_MS),
    "a rejected refresh is retried once",
  );
  assertHumanDelays(f.calls.scheduled, now);
  assertAgentDelays(f.calls.scheduled, now);
  assertRetentionDelay(f.calls.scheduled, now);
});

test("startup refreshes when one list-bearing agent has no stored ranges", async () => {
  await storeRangesFor(listAgents.filter((a) => a !== "ClaudeBot"));
  const f = fakes([{ updated: ["ClaudeBot"], failed: [] }]);
  const now = new Date();
  await startup(f.deps);
  await settle();
  assert.equal(f.calls.refresh, 1);
  assert.equal(f.calls.scheduled.length, 7, "a fully successful refresh does not retry IP lists");
  assertHumanDelays(f.calls.scheduled, now);
  assertAgentDelays(f.calls.scheduled, now);
  assertRetentionDelay(f.calls.scheduled, now);
});

test("startup skips the IP refresh when every list-bearing agent has ranges", async () => {
  await storeRangesFor(listAgents);
  const f = fakes([]);
  const now = new Date();
  await startup(f.deps);
  await settle();
  assert.equal(f.calls.refresh, 0);
  assert.equal(f.calls.scheduled.length, 7, "human timers still arm when IP lists are already present");
  assertHumanDelays(f.calls.scheduled, now);
  assertAgentDelays(f.calls.scheduled, now);
  assertRetentionDelay(f.calls.scheduled, now);
});

test("failed agents get exactly one retry after 60 seconds", async () => {
  const f = fakes([
    { updated: ["GPTBot"], failed: ["ClaudeBot"] },
    { updated: [], failed: ["ClaudeBot"] },
  ]);
  const now = new Date();
  await startup(f.deps);
  await settle();
  assert.equal(f.calls.refresh, 1);
  const retries = f.calls.scheduled.filter((s) => s.ms === IP_RETRY_MS);
  assert.ok(retries.length >= 1, "IP retry is still scheduled");
  assertHumanDelays(f.calls.scheduled, now);
  assertAgentDelays(f.calls.scheduled, now);
  assertRetentionDelay(f.calls.scheduled, now);
  const before = f.calls.scheduled.length;

  retries[retries.length - 1].fn();
  await settle();
  assert.equal(f.calls.refresh, 2, "the retry runs the refresh again");
  assert.equal(f.calls.scheduled.length, before, "a failed retry is not retried again");
});

test("a thrown retention run still arms seven timers", async () => {
  await storeRangesFor(listAgents);
  const f = fakes([]);
  const now = new Date();
  await startup({
    ...f.deps,
    retain: async () => {
      throw new Error("retention down");
    },
  });
  await settle();
  assert.equal(f.calls.scheduled.length, 7);
  assertHumanDelays(f.calls.scheduled, now);
  assertAgentDelays(f.calls.scheduled, now);
  assertRetentionDelay(f.calls.scheduled, now);
});

test("startup rejects when migrations cannot run", async () => {
  const broken = createDb("postgres://radar:wrong@127.0.0.1:1/none");
  const f = fakes([]);
  await assert.rejects(startup({ ...f.deps, database: broken.db, pool: broken.pool }), (err: Error & { code?: string }) => {
    assert.equal(err.code, "ECONNREFUSED");
    return true;
  });
  await broken.pool.end();
});
