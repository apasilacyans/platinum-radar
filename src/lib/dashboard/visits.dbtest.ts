// src/lib/dashboard/visits.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { agentEvents } from "@/db/events";
import { freshTestDb, seedSite } from "@/test/db";
import type { DashboardQuery } from "./range";
import { loadVisits } from "./visits";

type Scope = { teamId: string; siteId: string };

const NOW = new Date("2026-12-04T14:00:00Z");

let db: Db;
let pool: Pool;
let main: Scope;
let other: Scope;

before(async () => {
  ({ db, pool } = await freshTestDb());
  const a = await seedSite(db);
  main = { teamId: a.team.id, siteId: a.site.id };
  const b = await seedSite(db, "other.example");
  other = { teamId: b.team.id, siteId: b.site.id };

  // v1: a pageview, a scroll and a click, five seconds apart.
  await seedEvent(main, "v1", "2026-12-04T12:00:00Z", "pageview", "/pricing");
  await seedEvent(main, "v1", "2026-12-04T12:00:05Z", "scroll", "/pricing", { data: { depth: 50 } });
  await seedEvent(main, "v1", "2026-12-04T12:00:10Z", "click", "/pricing", { data: { tag: "a", text: "Buy" } });
  // v2 is newer.
  await seedEvent(main, "v2", "2026-12-04T13:00:00Z", "pageview", "/");
  // v3: copy, a query string and fragment on the path, and a type that is not a step.
  await seedEvent(main, "v3", "2026-12-04T11:00:00Z", "pageview", "/docs?x=1#top");
  await seedEvent(main, "v3", "2026-12-04T11:00:01Z", "copy", "/docs", { data: { text: "npm i" } });
  await seedEvent(main, "v3", "2026-12-04T11:00:02Z", "robots", "/robots.txt");
  // v4: a different agent, so agent filters drop it.
  await seedEvent(main, "v4", "2026-12-04T10:00:00Z", "pageview", "/", {}, "ClaudeBot");
  // Same id on another site must stay invisible, and so must its newer visit.
  await seedEvent(other, "v1", "2026-12-04T12:00:03Z", "pageview", "/secret");
  await seedEvent(other, "v-other", "2026-12-04T13:30:00Z", "pageview", "/secret");
});
after(() => pool.end());

async function seedEvent(
  scope: Scope,
  visitId: string,
  ts: string,
  type: string,
  path: string,
  raw: Record<string, unknown> = {},
  agent = "GPTBot",
) {
  await db.insert(agentEvents).values({
    ...scope,
    ts: new Date(ts),
    source: "worker",
    visitId,
    agent,
    category: "training_crawler",
    verification: "verified",
    type,
    path,
    raw,
  });
}

function query(overrides: Partial<DashboardQuery> = {}): DashboardQuery {
  return {
    from: "2026-12-04",
    to: "2026-12-04",
    agent: null,
    category: null,
    verification: null,
    visit: null,
    ...overrides,
  };
}

test("without a selected visit the newest visit opens and its steps are listed", async () => {
  const report = await loadVisits(db, main, query(), NOW, 90);
  assert.equal(report.kind, "visits");
  if (report.kind !== "visits") return;
  assert.deepEqual(report.visitIds, ["v2", "v1", "v3", "v4"]);
  assert.deepEqual(report.steps, [
    { ts: new Date("2026-12-04T13:00:00Z"), elapsedMs: 0, type: "pageview", label: "/" },
  ]);
});

test("a selected visit opens with labels and elapsed time from its first step", async () => {
  const report = await loadVisits(db, main, query({ visit: "v1" }), NOW, 90);
  assert.equal(report.kind, "visits");
  if (report.kind !== "visits") return;
  assert.deepEqual(
    report.steps.map((s) => [s.type, s.label, s.elapsedMs]),
    [
      ["pageview", "/pricing", 0],
      ["scroll", "50", 5000],
      ["click", "a Buy", 10000],
    ],
  );
});

test("copy shows the stored text, the pathname drops query and fragment, and other types are not steps", async () => {
  const report = await loadVisits(db, main, query({ visit: "v3" }), NOW, 90);
  assert.equal(report.kind, "visits");
  if (report.kind !== "visits") return;
  assert.deepEqual(
    report.steps.map((s) => [s.type, s.label]),
    [
      ["pageview", "/docs"],
      ["copy", "npm i"],
    ],
  );
});

test("a selected visit that is not in the list falls back to the newest", async () => {
  const report = await loadVisits(db, main, query({ visit: "nope" }), NOW, 90);
  assert.equal(report.kind, "visits");
  if (report.kind !== "visits") return;
  assert.deepEqual(report.steps.map((s) => s.label), ["/"]);
});

test("filters narrow the visit list", async () => {
  const claude = await loadVisits(db, main, query({ agent: "ClaudeBot" }), NOW, 90);
  assert.equal(claude.kind === "visits" && claude.visitIds.join(), "v4");
  const none = await loadVisits(db, main, query({ verification: "spoofed" }), NOW, 90);
  assert.deepEqual(none, { kind: "visits", visitIds: [], visits: [], steps: [] });
});

test("another site's visits and same-id events are not shown", async () => {
  const report = await loadVisits(db, main, query({ visit: "v1" }), NOW, 90);
  assert.equal(report.kind, "visits");
  if (report.kind !== "visits") return;
  assert.equal(report.visitIds.includes("v-other"), false);
  assert.equal(report.steps.length, 3);
  assert.equal(report.steps.some((s) => s.label === "/secret"), false);
});

test("a range that starts before the retention cutoff returns older", async () => {
  const report = await loadVisits(db, main, query({ from: "2026-09-04" }), NOW, 90);
  assert.deepEqual(report, { kind: "older" });
});
