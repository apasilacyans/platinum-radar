// src/db/partitions.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { monthPartitions } from "./partitions";

test("covers this month and the next two, crossing a year", () => {
  const parts = monthPartitions(new Date("2026-12-02T15:00:00Z"));
  assert.deepEqual(parts, [
    { name: "agent_events_y2026m12", from: "2026-12-01T00:00:00.000Z", to: "2027-01-01T00:00:00.000Z" },
    { name: "agent_events_y2027m01", from: "2027-01-01T00:00:00.000Z", to: "2027-02-01T00:00:00.000Z" },
    { name: "agent_events_y2027m02", from: "2027-02-01T00:00:00.000Z", to: "2027-03-01T00:00:00.000Z" },
  ]);
});

test("ahead = 0 returns only the current month", () => {
  assert.equal(monthPartitions(new Date("2026-03-31T23:59:59Z"), 0).length, 1);
  assert.equal(monthPartitions(new Date("2026-03-31T23:59:59Z"), 0)[0].name, "agent_events_y2026m03");
});
