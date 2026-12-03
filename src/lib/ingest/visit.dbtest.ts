// src/lib/ingest/visit.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { freshTestDb } from "@/test/db";
import { getDailySalt } from "./visit";

let db: Db;
let pool: Pool;
before(async () => ({ db, pool } = await freshTestDb()));
after(() => pool.end());

test("one salt per day, and older salts are deleted", async () => {
  const day1 = new Date("2026-12-01T10:00:00Z");
  const day2 = new Date("2026-12-02T10:00:00Z");
  const s1 = await getDailySalt(db, day1);
  assert.equal(await getDailySalt(db, day1), s1);
  const s2 = await getDailySalt(db, day2);
  assert.notEqual(s2, s1);
  const { rows } = await pool.query("SELECT day::text FROM salts");
  assert.deepEqual(rows, [{ day: "2026-12-02" }]);
});

test("processes on both sides of midnight each get their day's salt", async () => {
  for (let round = 0; round < 10; round++) {
    const before = new Date(Date.UTC(2027, 0, 1 + round * 2, 23, 59, 59));
    const afterMidnight = new Date(before.getTime() + 2000);
    const calls = Array.from({ length: 10 }, (_, i) => getDailySalt(db, i % 2 ? afterMidnight : before));
    const results = await Promise.allSettled(calls);
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
    assert.equal(failed, undefined, String(failed?.reason));
    const salts = results.map((r) => (r as PromiseFulfilledResult<string>).value);
    assert.equal(new Set(salts.filter((_, i) => i % 2)).size, 1, "one salt for the new day");
  }
});
