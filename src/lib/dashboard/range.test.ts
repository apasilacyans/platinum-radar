// src/lib/dashboard/range.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { dashboardHref, insideRetention, parseDashboardQuery } from "./range";

const now = new Date("2026-12-04T15:00:00Z");

test("a missing range is the last 7 days and an unknown category is dropped", () => {
  const query = parseDashboardQuery(new URLSearchParams("category=nope&agent=GPTBot"), now);
  assert.deepEqual(query, {
    from: "2026-11-28",
    to: "2026-12-04",
    agent: "GPTBot",
    category: null,
    verification: null,
    visit: null,
  });
});

test("an inverted range falls back and a future from is clamped", () => {
  const inverted = parseDashboardQuery(new URLSearchParams("from=2026-12-06&to=2026-12-01"), now);
  assert.equal(inverted.from, "2026-11-28");
  const future = parseDashboardQuery(new URLSearchParams("from=2026-12-10&to=2026-12-10"), now);
  assert.equal(future.from, "2026-12-04");
});

test("retention includes the cutoff day and excludes the day before", () => {
  assert.equal(insideRetention("2026-09-05", now, 90), true);
  assert.equal(insideRetention("2026-09-04", now, 90), false);
});

test("the href keeps the filters", () => {
  const href = dashboardHref("/sites/s/agents", {
    from: "2026-12-01",
    to: "2026-12-04",
    agent: "GPTBot",
    category: "training_crawler",
    verification: null,
    visit: null,
  });
  assert.equal(href, "/sites/s/agents?from=2026-12-01&to=2026-12-04&agent=GPTBot&category=training_crawler");
});
