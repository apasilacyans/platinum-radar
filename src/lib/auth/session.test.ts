// src/lib/auth/session.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readSession, signSession } from "./session";

const SECRET = "s".repeat(32);
const NOW = new Date("2026-12-02T15:00:00Z");

test("a signed session reads back", () => {
  assert.deepEqual(readSession(signSession("user-1", NOW, SECRET), NOW, SECRET), { userId: "user-1" });
});

test("tampered, wrong-secret, expired, and garbage tokens are rejected", () => {
  const token = signSession("user-1", NOW, SECRET);
  const [payload, sig] = token.split(".");
  const forged = Buffer.from(JSON.stringify({ uid: "admin", exp: NOW.getTime() + 1e9 })).toString("base64url");
  assert.equal(readSession(`${forged}.${sig}`, NOW, SECRET), null);
  assert.equal(readSession(token, NOW, "t".repeat(32)), null);
  assert.equal(readSession(token, new Date(NOW.getTime() + 31 * 86_400_000), SECRET), null);
  assert.equal(readSession(`${payload}`, NOW, SECRET), null);
  assert.equal(readSession("garbage.garbage", NOW, SECRET), null);
  assert.equal(readSession(undefined, NOW, SECRET), null);
});

test("a signature with the right character length but non-ASCII bytes is rejected, not thrown", () => {
  const [payload, sig] = signSession("user-1", NOW, SECRET).split(".");
  assert.equal(readSession(`${payload}.${"é".repeat(sig.length)}`, NOW, SECRET), null);
});
