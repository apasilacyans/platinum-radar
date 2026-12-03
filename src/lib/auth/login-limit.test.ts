// src/lib/auth/login-limit.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { createLoginLimiter } from "./login-limit";

test("five attempts per minute per IP, across emails", () => {
  let t = 0;
  const limiter = createLoginLimiter(() => t);
  for (let i = 0; i < 5; i++) assert.equal(limiter.allow("81.17.42.9", `u${i}@example.com`), true);
  assert.equal(limiter.allow("81.17.42.9", "u9@example.com"), false);
  assert.equal(limiter.allow("81.17.42.10", "u9@example.com"), true, "other IPs are unaffected");
  t = 12_000;
  assert.equal(limiter.allow("81.17.42.9", "u10@example.com"), true, "one attempt back after 12 seconds");
});

test("five attempts per minute per email, across IPs", () => {
  const limiter = createLoginLimiter(() => 0);
  for (let i = 0; i < 5; i++) assert.equal(limiter.allow(`81.17.42.${i}`, "owner@example.com"), true);
  assert.equal(limiter.allow("81.17.42.99", "owner@example.com"), false);
  assert.equal(limiter.allow("81.17.42.99", "other@example.com"), true);
});

test("an IP over its limit does not spend the email's attempts", () => {
  const limiter = createLoginLimiter(() => 0);
  for (let i = 0; i < 5; i++) limiter.allow("81.17.42.9", `u${i}@example.com`);
  for (let i = 0; i < 20; i++) assert.equal(limiter.allow("81.17.42.9", "owner@example.com"), false);
  assert.equal(limiter.allow("81.17.42.10", "owner@example.com"), true);
});

test("without a client IP only the email bucket applies", () => {
  const limiter = createLoginLimiter(() => 0);
  for (let i = 0; i < 5; i++) assert.equal(limiter.allow(null, "owner@example.com"), true);
  assert.equal(limiter.allow(null, "owner@example.com"), false);
  assert.equal(limiter.allow(null, "other@example.com"), true);
});
