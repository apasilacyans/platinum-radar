// src/lib/ingest/visit.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSaltCache, utcDay, visitId } from "./visit";

test("visit IDs are stable for the same inputs and differ otherwise", () => {
  const a = visitId("salt", "site", "81.17.42.9", "UA");
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.equal(a, visitId("salt", "site", "81.17.42.9", "UA"));
  assert.notEqual(a, visitId("salt2", "site", "81.17.42.9", "UA"));
  assert.notEqual(a, visitId("salt", "site", "81.17.42.9", "UA2"));
  assert.notEqual(a, visitId("salt", "site2", "81.17.42.9", "UA"));
});

test("utcDay uses UTC", () => {
  assert.equal(utcDay(new Date("2026-12-02T23:30:00-04:00")), "2026-12-03");
});

test("the salt cache loads once per UTC day", async () => {
  let loads = 0;
  const cache = createSaltCache(async (now) => `salt-${utcDay(now)}-${++loads}`);
  assert.equal(await cache(new Date("2026-12-02T01:00:00Z")), "salt-2026-12-02-1");
  assert.equal(await cache(new Date("2026-12-02T23:00:00Z")), "salt-2026-12-02-1");
  assert.equal(await cache(new Date("2026-12-03T00:00:01Z")), "salt-2026-12-03-2");
});
