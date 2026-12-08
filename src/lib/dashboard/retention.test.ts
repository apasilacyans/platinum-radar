// src/lib/dashboard/retention.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { retentionCutoff } from "./retention";

test("the cutoff is the UTC midnight retention days before today", () => {
  assert.equal(retentionCutoff(new Date("2026-12-04T12:00:00Z"), 90).toISOString(), "2026-09-05T00:00:00.000Z");
  assert.equal(retentionCutoff(new Date("2026-12-04T00:30:00Z"), 90).toISOString(), "2026-09-05T00:00:00.000Z");
});
