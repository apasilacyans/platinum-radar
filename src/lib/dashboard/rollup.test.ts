// src/lib/dashboard/rollup.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { rollupAgentHits, type AgentHit } from "./rollup";

const hit = (over: Partial<AgentHit>): AgentHit => ({
  teamId: "t",
  siteId: "s",
  ts: new Date("2026-12-04T12:00:00Z"),
  visitId: "v1",
  agent: "GPTBot",
  category: "training_crawler",
  verification: "verified",
  type: "pageview",
  path: "/pricing",
  robotsAllowed: true,
  isLlms: false,
  depth: null,
  ...over,
});

test("two paths are two rows and one daily visit", () => {
  const rows = rollupAgentHits([
    hit({ path: "/pricing?q=secret" }),
    hit({ path: "/docs", type: "scroll", depth: 25 }),
    hit({ path: "/docs", type: "scroll", depth: 75 }),
    hit({ path: "/docs", type: "request", robotsAllowed: false, isLlms: true }),
  ]);
  const paths = rows.filter((r) => r.path !== null);
  const total = rows.find((r) => r.path === null);
  assert.equal(paths.length, 2);
  assert.equal(paths.find((r) => r.path === "/pricing")?.pageviews, 1);
  assert.equal(paths.find((r) => r.path === "/docs")?.maxScroll, 75);
  assert.equal(paths.find((r) => r.path === "/docs")?.robotsViolations, 1);
  assert.equal(paths.find((r) => r.path === "/docs")?.llmsHits, 1);
  assert.equal(total?.visits, 1);
  assert.equal(total?.pageviews, 1);
  assert.equal(total?.maxScroll, null);
});

test("a visit that crosses midnight is two days", () => {
  const rows = rollupAgentHits([
    hit({ ts: new Date("2026-12-04T23:50:00Z"), path: "/a" }),
    hit({ ts: new Date("2026-12-05T00:10:00Z"), path: "/a" }),
  ]);
  const days = new Set(rows.filter((r) => r.path === null).map((r) => r.day));
  assert.deepEqual([...days].sort(), ["2026-12-04", "2026-12-05"]);
});
