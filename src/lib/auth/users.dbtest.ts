// src/lib/auth/users.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { freshTestDb } from "@/test/db";
import { claimOwner, countUsers, createOwner, findUserByEmail, findUserById, OwnerExistsError } from "./users";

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

test("claiming a claimed install is refused before the password is hashed", async () => {
  let hashed = 0;
  const hash = async (p: string) => {
    hashed++;
    return `h:${p}`;
  };
  await assert.rejects(claimOwner(db, { email: "late@example.com", password: "long-enough-pw" }, hash), OwnerExistsError);
  assert.equal(hashed, 0);
});

test("claiming an empty install hashes the password and creates the owner", async () => {
  await pool.query("TRUNCATE teams CASCADE");
  const { userId } = await claimOwner(db, { email: "first@example.com", password: "long-enough-pw" }, async (p) => `h:${p}`);
  assert.equal((await findUserByEmail(db, "first@example.com"))?.passwordHash, "h:long-enough-pw");
  assert.equal((await findUserById(db, userId))?.email, "first@example.com");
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
