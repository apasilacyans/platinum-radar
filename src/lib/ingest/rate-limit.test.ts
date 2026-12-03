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
