// src/lib/auth/users.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { freshTestDb } from "@/test/db";
import { countUsers, createOwner, findUserByEmail, findUserById, OwnerExistsError } from "./users";

let db: Db;
let pool: Pool;
before(async () => ({ db, pool } = await freshTestDb()));
after(() => pool.end());

test("the first owner is created with a team; a second owner is refused", async () => {
  assert.equal(await countUsers(db), 0);
  const { userId, teamId } = await createOwner(db, { email: "owner@example.com", passwordHash: "h" });
  assert.equal(await countUsers(db), 1);
  assert.deepEqual(await findUserById(db, userId), { id: userId, email: "owner@example.com", teamId });
  assert.equal((await findUserByEmail(db, "owner@example.com"))?.id, userId);
  await assert.rejects(createOwner(db, { email: "second@example.com", passwordHash: "h" }), OwnerExistsError);
});

test("concurrent setup submissions create exactly one owner", async () => {
  await pool.query("TRUNCATE teams CASCADE");
  const results = await Promise.allSettled(
    Array.from({ length: 5 }, (_, i) => createOwner(db, { email: `race${i}@example.com`, passwordHash: "h" })),
  );
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  for (const r of results) if (r.status === "rejected") assert.ok(r.reason instanceof OwnerExistsError);
  assert.equal(await countUsers(db), 1);
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM teams");
  assert.equal(rows[0].n, 1);
});
