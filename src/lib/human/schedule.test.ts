// src/lib/human/schedule.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { msUntilNextHourMinute, msUntilUtc } from "./schedule";

test("the delay lands on the next minute 5 and the next 00:20", () => {
  assert.equal(msUntilNextHourMinute(new Date("2026-12-03T10:05:00Z"), 5), 60 * 60 * 1000);
  assert.equal(msUntilNextHourMinute(new Date("2026-12-03T10:04:00Z"), 5), 60 * 1000);
  assert.equal(msUntilNextHourMinute(new Date("2026-12-03T23:50:00Z"), 5), 15 * 60 * 1000);
  assert.equal(msUntilUtc(new Date("2026-12-03T00:20:00Z"), 0, 20), 24 * 60 * 60 * 1000);
  assert.equal(msUntilUtc(new Date("2026-12-03T00:19:00Z"), 0, 20), 60 * 1000);
});
