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

test("an attacker IP failing repeatedly cannot lock the owner out from another IP", () => {
  let t = 0;
  const limiter = createLoginLimiter(() => t);
  const attack = () => {
    if (limiter.allow("81.17.42.9", "owner@example.com")) limiter.failed("owner@example.com");
  };
  // A burst that spends the IP's whole bucket, then one attempt each time it refills.
  for (let i = 0; i < 20; i++) attack();
  for (t = 12_000; t <= 10 * 60_000; t += 12_000) attack();
  t -= 6_000;
  assert.equal(limiter.allow("192.0.2.7", "owner@example.com"), true, "the owner still gets in");
});

test("failed logins drain the email bucket at 20 per minute; successes do not", () => {
  const limiter = createLoginLimiter(() => 0);
  for (let i = 0; i < 100; i++) assert.equal(limiter.allow(`81.17.${i}.1`, "owner@example.com"), true, "successes are free");
  for (let i = 0; i < 20; i++) {
    assert.equal(limiter.allow(`81.18.${i}.1`, "owner@example.com"), true);
    limiter.failed("owner@example.com");
  }
  assert.equal(limiter.allow("81.19.0.1", "owner@example.com"), false, "20 failures from many IPs lock the email");
  assert.equal(limiter.allow("81.19.0.1", "other@example.com"), true);
});

test("IPv6 attempts share a bucket per /64", () => {
  const limiter = createLoginLimiter(() => 0);
  for (let i = 1; i <= 5; i++) assert.equal(limiter.allow(`2001:db8:1:2::${i}`, `u${i}@example.com`), true);
  assert.equal(limiter.allow("2001:db8:1:2:ffff::9", "u9@example.com"), false);
  assert.equal(limiter.allow("2001:db8:1:3::1", "u9@example.com"), true);
});

test("without a client IP only the email bucket applies", () => {
  const limiter = createLoginLimiter(() => 0);
  for (let i = 0; i < 20; i++) {
    assert.equal(limiter.allow(null, "owner@example.com"), true);
    limiter.failed("owner@example.com");
  }
  assert.equal(limiter.allow(null, "owner@example.com"), false);
  assert.equal(limiter.allow(null, "other@example.com"), true);
});
