// src/lib/jobs/clock.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { nextWake, RADAR_JOBS } from "./clock";

const ids = (iso: string) => nextWake(new Date(iso), RADAR_JOBS).ids;

test("minute 5 runs both hourly rollups together", () => {
  const wake = nextWake(new Date("2026-12-07T12:00:00Z"), RADAR_JOBS);
  assert.equal(wake.at.toISOString(), "2026-12-07T12:05:00.000Z");
  assert.equal(wake.ms, 5 * 60 * 1000);
  assert.deepEqual(wake.ids, ["human-hourly", "agent-hourly"]);
});

test("just after midnight the next slot is the agent daily rollup", () => {
  assert.deepEqual(ids("2026-12-07T00:10:00Z"), ["agent-daily"]);
});

test("Sunday before 04:00 the next slot is the ASN refresh", () => {
  const wake = nextWake(new Date("2026-12-06T03:30:00Z"), RADAR_JOBS);
  assert.equal(wake.at.toISOString(), "2026-12-06T04:00:00.000Z");
  assert.deepEqual(wake.ids, ["asn"]);
});

test("Monday morning the next slot is the weekly email", () => {
  const wake = nextWake(new Date("2026-12-07T07:30:00Z"), RADAR_JOBS);
  assert.equal(wake.at.toISOString(), "2026-12-07T08:00:00.000Z");
  assert.deepEqual(wake.ids, ["email"]);
});

test("a slot that is exactly now waits for the following occurrence", () => {
  assert.deepEqual(ids("2026-12-07T08:00:00.000Z"), ["human-hourly", "agent-hourly"]);
});
