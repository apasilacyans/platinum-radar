// snippet/src/engaged.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { createEngagedTimer } from "./engaged";

test("only visible time counts, and it caps at 1800 seconds", () => {
  let now = 0;
  const timer = createEngagedTimer(() => now);
  timer.show();
  now = 12_500;
  timer.hide();
  now = 50_000;
  assert.equal(timer.seconds(), 12);
  now = 2_000_000_000;
  timer.show();
  now = 4_000_000_000;
  assert.equal(timer.seconds(), 1800);
});
