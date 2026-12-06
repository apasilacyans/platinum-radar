// src/lib/dashboard/shares.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { sharePercents } from "./shares";

test("shares that round up on their own still add to 100", () => {
  const out = sharePercents([1, 2, 2, 2]);
  assert.equal(
    out.reduce((a, b) => a + b, 0),
    100,
  );
  assert.equal(out[0], 14);
  assert.deepEqual(out, [14, 29, 29, 28]);
});

test("all zero counts give all zero percents", () => {
  assert.deepEqual(sharePercents([0, 0, 0, 0]), [0, 0, 0, 0]);
});
