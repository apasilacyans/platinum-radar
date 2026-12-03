// src/lib/sites/keys.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeys, hashKey } from "./keys";

test("keys have the expected shape and are random", () => {
  const a = generateKeys();
  const b = generateKeys();
  assert.match(a.publicKey, /^pk_[A-Za-z0-9_-]{24}$/);
  assert.match(a.secretKey, /^sk_[A-Za-z0-9_-]{43}$/);
  assert.notEqual(a.publicKey, b.publicKey);
});

test("hashKey is a stable sha256 hex", () => {
  assert.match(hashKey("sk_x"), /^[0-9a-f]{64}$/);
  assert.equal(hashKey("sk_x"), hashKey("sk_x"));
});
