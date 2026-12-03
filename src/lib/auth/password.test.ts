// src/lib/auth/password.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { hashPassword, verifyPassword } from "./password";

test("argon2id hashes verify only with the right password", async () => {
  const hash = await hashPassword("correct horse battery");
  assert.match(hash, /^\$argon2id\$/);
  assert.equal(await verifyPassword(hash, "correct horse battery"), true);
  assert.equal(await verifyPassword(hash, "wrong horse battery"), false);
  assert.equal(await verifyPassword("not-a-hash", "x"), false);
});
