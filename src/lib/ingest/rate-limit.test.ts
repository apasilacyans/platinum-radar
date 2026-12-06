// src/lib/ingest/rate-limit.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRateLimiter } from "./rate-limit";

test("allows the burst, refuses the next, refills over time, per key", () => {
  let t = 0;
  const limiter = createRateLimiter({ ratePerSec: 2, burst: 2, now: () => t });
  assert.equal(limiter.take("a"), true);
  assert.equal(limiter.take("a"), true);
  assert.equal(limiter.take("a"), false);
  assert.equal(limiter.take("b"), true, "other sites are unaffected");
  t = 500;
  assert.equal(limiter.take("a"), true, "one token back after half a second");
  assert.equal(limiter.take("a"), false);
});

test("memory is bounded: the least recently used buckets are evicted over maxKeys", () => {
  const limiter = createRateLimiter({ ratePerSec: 1, burst: 1, maxKeys: 100, now: () => 0 });
  assert.equal(limiter.take("hot"), true);
  for (let i = 0; i < 10_000; i++) {
    limiter.take(`ip-${i}`);
    if (i % 10 === 0) limiter.take("hot");
  }
  assert.ok(limiter.size() <= 100, `size ${limiter.size()}`);
  assert.equal(limiter.take("hot"), false, "a recently used bucket keeps its state");
});
