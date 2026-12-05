// src/db/agent-stats.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import { freshTestDb } from "@/test/db";

let pool: Pool;

before(async () => {
  ({ pool } = await freshTestDb());
});
after(() => pool.end());

test("daily_agent_stats exists and the null path is unique per group", async () => {
  const reg = await pool.query("SELECT to_regclass('public.daily_agent_stats') AS t");
  assert.equal(reg.rows[0].t, "daily_agent_stats");
  const index = await pool.query(
    "SELECT indexdef FROM pg_indexes WHERE indexname = 'daily_agent_stats_grain'",
  );
  assert.match(index.rows[0].indexdef, /NULLS NOT DISTINCT/);
});
