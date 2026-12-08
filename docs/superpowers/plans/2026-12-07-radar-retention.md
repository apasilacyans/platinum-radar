# Radar retention Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Delete raw `agent_events` older than the dashboard retention window, after filling any missing daily rollup, and drop month partitions that are empty and fully expired.

**Architecture:** `retentionCutoff` is the UTC midnight the dashboard already uses. `fillAgentDaysBefore` reuses the per-site rollup writer and the rollup lock, and only for site-days that have no row. `deleteExpiredAgentEvents` holds a new retention lock, fills, deletes eligible events in one statement, then drops empty expired partitions. Startup calls that job once and arms a seventh timer for 01:00 UTC.

**Tech Stack:** Next.js 16.5 (App Router), TypeScript, Drizzle ORM 0.45 on `pg`, Postgres 17, node:test via tsx.

**Spec:** `docs/superpowers/specs/2026-12-07-radar-retention-design.md`

**Work repo:** branch `plan-4-retention` from `origin/main`. Do not commit onto `plan-3-dashboard`, `human-analytics`, or `plan-1-foundation`.

## Global Constraints

- The cutoff is the UTC day `RETENTION_DAYS` before today, the same day `insideRetention` uses. Today is the UTC date of `now`. Events with `ts` strictly before that day's `00:00:00.000Z` are eligible. Events on the cutoff day stay.
- With `RETENTION_DAYS` 90 and `now` at `2026-12-04T12:00:00Z` or `2026-12-04T00:30:00Z`, the cutoff is `2026-09-05T00:00:00.000Z`.
- A site-day has a rollup when any `daily_agent_stats` row exists for that site and day. A site-day that already has a row is not rewritten.
- The fill uses the existing per-site writer. The whole-day rebuild is not used.
- The retention lock is `7_274_004`. The agent rollup lock is `7_274_003`. The human rollup lock is `7_274_002`. The migration lock is `7_274_001`. The retention lock is acquired first. The rollup lock is acquired second, and only around the fill.
- Each lock is tried once. A busy retention lock logs and returns with nothing filled, deleted, or dropped. A busy rollup lock skips the fill and still deletes site-days that already have a row.
- One site's fill failure is logged and skipped. When every missing site-day fails, the error is logged and the delete still runs for site-days that already had a row.
- The delete is one statement. When it throws, no partition is dropped.
- A partition is dropped only when its name matches `agent_events_yYYYYmMM`, its exclusive upper bound is at or before the cutoff, and it contains no rows. `agent_events_default` is never dropped. One drop failure is logged and the loop continues.
- `human_pageviews`, `human_daily`, and `ai_referrals` stay. This plan does not change the timestamp clamp.
- Startup calls the job once, directly. That call is not one of the scheduled delays. A seventh timer uses the next 01:00 UTC. The existing six delays stay. A throw from the direct call is logged and the seven timers are still armed. A throw from the timer is logged and the next 01:00 is still armed.
- Every new source file starts with a path comment. Do not run `drizzle-kit generate`.

## File map

- `src/lib/dashboard/retention.ts` owns the cutoff, the retention lock, the delete, and the partition drop.
- `src/lib/dashboard/rebuild.ts` gains `fillAgentDaysBefore`. The per-site writer stays private.
- `src/lib/startup.ts` calls the job and arms the seventh timer.
- `src/lib/dashboard/retention.test.ts` pins the cutoff.
- `src/lib/dashboard/rebuild.dbtest.ts` pins the fill.
- `src/lib/dashboard/retention.dbtest.ts` pins delete, partitions, and the locks.
- `src/lib/startup.dbtest.ts` pins the seventh timer.

## Review Focus

1. An existing rollup of 7 pageviews must still be 7 after the raw events are gone. Rewriting it would change the chart. Pinned in Task 3.
2. The cutoff is that UTC midnight, including when `now` is `2026-12-04T00:30:00Z`. A rolling 90 days from the clock would delete events on the morning of 5 September. Pinned in Task 1.
3. A failed fill keeps that site's events, and a month partition that still holds them stays. Pinned in Task 3.
4. A busy rollup lock skips the fill and still deletes a site-day that already has a row. The site-day with no row keeps its events. Pinned in Task 3.
5. A delete that throws leaves every partition in place, including an empty expired one. Pinned in Task 3.

---

### Task 1: Retention cutoff

**Files:**
- Create: `src/lib/dashboard/retention.ts`
- Create: `src/lib/dashboard/retention.test.ts`
- Copy: `docs/superpowers/specs/2026-12-07-radar-retention-design.md` and this plan into the work repo's `docs/superpowers/`

**Interfaces:**
- Produces: `retentionCutoff(now: Date, retentionDays: number): Date`. The returned instant is `00:00:00.000Z` on the UTC day `retentionDays` before today.

- [ ] **Step 1: Copy the spec and this plan**

Copy both files from the planning repo into the work repo:

- `docs/superpowers/specs/2026-12-07-radar-retention-design.md`
- `docs/superpowers/plans/2026-12-07-radar-retention.md`

- [ ] **Step 2: Write the failing test**

```ts
// src/lib/dashboard/retention.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { retentionCutoff } from "./retention";

test("the cutoff is the UTC midnight retention days before today", () => {
  assert.equal(retentionCutoff(new Date("2026-12-04T12:00:00Z"), 90).toISOString(), "2026-09-05T00:00:00.000Z");
  assert.equal(retentionCutoff(new Date("2026-12-04T00:30:00Z"), 90).toISOString(), "2026-09-05T00:00:00.000Z");
});
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `npx tsx --test src/lib/dashboard/retention.test.ts`

Expected: FAIL because `retentionCutoff` is not defined.

- [ ] **Step 4: Write the minimal implementation**

```ts
// src/lib/dashboard/retention.ts
// Deletes raw agent events older than the dashboard retention window.

export function retentionCutoff(now: Date, retentionDays: number): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - retentionDays));
}
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `npx tsx --test src/lib/dashboard/retention.test.ts`

Expected: PASS, 1 test.

- [ ] **Step 6: Commit**

```bash
git add docs/superpowers/specs/2026-12-07-radar-retention-design.md docs/superpowers/plans/2026-12-07-radar-retention.md src/lib/dashboard/retention.ts src/lib/dashboard/retention.test.ts
git commit -m "$(cat <<'EOF'
feat: compute the agent retention cutoff

EOF
)"
```

### Task 2: Fill missing site-days before the cutoff

**Files:**
- Modify: `src/lib/dashboard/rebuild.ts`
- Test: `src/lib/dashboard/rebuild.dbtest.ts`

**Interfaces:**
- Consumes: private `withAgentLock` and `replaceSiteDays` in `src/lib/dashboard/rebuild.ts`. `AGENT_ROLLUP_LOCK` is `7_274_003`.
- Produces: `fillAgentDaysBefore(pool: Pool, before: Date): Promise<"filled" | "busy">`. It selects site-days with `ts < before` and no `daily_agent_stats` row, then runs the per-site writer. A site-day that already has a row is not selected. An empty selection returns `"filled"`. When every selected site fails, the existing writer throws after the lock is released. A busy rollup lock returns `"busy"`.

- [ ] **Step 1: Write the failing test**

Add this test to `src/lib/dashboard/rebuild.dbtest.ts`. Import `fillAgentDaysBefore` from `./rebuild`.

```ts
test("filling days before a cutoff writes missing rollups and leaves an existing 7", async () => {
  const kept = await seedSite(db, "kept-fill.example.com");
  const missing = await seedSite(db, "missing-fill.example.com");
  const later = await seedSite(db, "later-fill.example.com");
  await pool.query(
    `INSERT INTO daily_agent_stats (team_id, site_id, day, agent, category, verification, path, events, pageviews, visits, robots_violations, llms_hits)
     VALUES ($1, $2, '2026-08-15', 'GPTBot', 'training_crawler', 'verified', NULL, 7, 7, 1, 0, 0)`,
    [kept.team.id, kept.site.id],
  );
  await db.insert(agentEvents).values([
    event(kept.team.id, kept.site.id, "2026-08-15T08:00:00Z", "/kept"),
    event(missing.team.id, missing.site.id, "2026-08-15T09:00:00Z", "/missing"),
    event(later.team.id, later.site.id, "2026-09-05T09:00:00Z", "/later"),
  ]);

  assert.equal(await fillAgentDaysBefore(pool, new Date("2026-09-05T00:00:00.000Z")), "filled");

  const keptRows = await statsFor(kept.site.id, "2026-08-15");
  assert.equal(keptRows.length, 1);
  assert.equal(keptRows[0].pageviews, 7);
  const filled = await statsFor(missing.site.id, "2026-08-15");
  assert.equal(filled.find((r) => r.path === null).pageviews, 1);
  assert.equal((await statsFor(later.site.id, "2026-09-05")).length, 0);
  const raw = await pool.query("SELECT path FROM agent_events WHERE site_id = ANY($1::uuid[]) ORDER BY path", [
    [kept.site.id, missing.site.id, later.site.id],
  ]);
  assert.deepEqual(raw.rows.map((r) => r.path), ["/kept", "/later", "/missing"]);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/dashboard/rebuild.dbtest.ts`

Expected: FAIL because `fillAgentDaysBefore` is not exported.

- [ ] **Step 3: Write the minimal implementation**

Add this export to `src/lib/dashboard/rebuild.ts`, below `catchUpAgentRollups`. It must call `replaceSiteDays` and must not call `rebuildAgentDay`.

```ts
// Fills site-days strictly before `before` that have raw events and no rollup row.
// A site-day that already has a row is not selected, so its stored counts stay.
export async function fillAgentDaysBefore(pool: Pool, before: Date): Promise<"filled" | "busy"> {
  const result = await withAgentLock(pool, async (client) => {
    const missing = await client.query<{ site_id: string; day: string }>(
      `SELECT DISTINCT e.site_id, (e.ts AT TIME ZONE 'UTC')::date::text AS day
       FROM agent_events e
       WHERE e.ts < $1
         AND NOT EXISTS (
           SELECT 1 FROM daily_agent_stats d
           WHERE d.site_id = e.site_id
             AND d.day = (e.ts AT TIME ZONE 'UTC')::date
         )
       ORDER BY 2, 1`,
      [before],
    );
    await replaceSiteDays(
      client,
      missing.rows.map((row) => ({ siteId: row.site_id, day: row.day })),
    );
  });
  return result === "busy" ? "busy" : "filled";
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/dashboard/rebuild.dbtest.ts`

Expected: PASS, including the previous rebuild tests.

- [ ] **Step 5: Commit**

```bash
git add src/lib/dashboard/rebuild.ts src/lib/dashboard/rebuild.dbtest.ts
git commit -m "$(cat <<'EOF'
feat: fill agent days that are about to expire

EOF
)"
```

### Task 3: Delete expired events and drop empty months

**Files:**
- Modify: `src/lib/dashboard/retention.ts`
- Create: `src/lib/dashboard/retention.dbtest.ts`

**Interfaces:**
- Consumes: `retentionCutoff(now, retentionDays)` from Task 1. `fillAgentDaysBefore(pool, before)` from Task 2. `partitionUpperBound(name)` from `src/db/partitions.ts`.
- Produces: `AGENT_RETENTION_LOCK = 7_274_004`. `deleteExpiredAgentEvents(db: Db, pool: Pool, now: Date, retentionDays: number): Promise<void>`. Startup in Task 4 passes `env().RETENTION_DAYS` as the fourth argument.

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/dashboard/retention.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { agentEvents } from "@/db/events";
import { aiReferrals } from "@/db/schema";
import { humanDaily, humanPageviews } from "@/db/human";
import { freshTestDb, seedSite } from "@/test/db";
import { AGENT_ROLLUP_LOCK } from "./rebuild";
import { AGENT_RETENTION_LOCK, deleteExpiredAgentEvents } from "./retention";

const NOW = new Date("2026-12-04T12:00:00Z");

let db: Db;
let pool: Pool;

before(async () => {
  ({ db, pool } = await freshTestDb());
});
after(() => pool.end());

function event(team: string, site: string, ts: string, path: string): typeof agentEvents.$inferInsert {
  return {
    teamId: team,
    siteId: site,
    ts: new Date(ts),
    source: "worker",
    visitId: "visit-1",
    agent: "GPTBot",
    category: "training_crawler",
    verification: "verified",
    type: "pageview",
    path,
  };
}

async function addAgentMonth(year: number, month: number) {
  const name = `agent_events_y${year}m${String(month).padStart(2, "0")}`;
  const from = new Date(Date.UTC(year, month - 1, 1)).toISOString();
  const to = new Date(Date.UTC(year, month, 1)).toISOString();
  await pool.query(`CREATE TABLE IF NOT EXISTS ${name} PARTITION OF agent_events FOR VALUES FROM ('${from}') TO ('${to}')`);
  return name;
}

async function pageviews(site: string, day: string) {
  const { rows } = await pool.query(
    "SELECT pageviews FROM daily_agent_stats WHERE site_id = $1 AND day = $2 AND path IS NULL",
    [site, day],
  );
  return rows[0]?.pageviews as number | undefined;
}

async function paths(site: string) {
  const { rows } = await pool.query("SELECT path FROM agent_events WHERE site_id = $1 ORDER BY path", [site]);
  return rows.map((r) => r.path as string);
}

test("events before the cutoff go and the cutoff day, today, and yesterday stay", async () => {
  const site = await seedSite(db, "window.example.com");
  await addAgentMonth(2026, 9);
  await db.insert(agentEvents).values([
    event(site.team.id, site.site.id, "2026-09-04T23:00:00Z", "/old"),
    event(site.team.id, site.site.id, "2026-09-05T00:00:00Z", "/cutoff"),
    event(site.team.id, site.site.id, "2026-12-03T12:00:00Z", "/yesterday"),
    event(site.team.id, site.site.id, "2026-12-04T12:00:00Z", "/today"),
  ]);

  await deleteExpiredAgentEvents(db, pool, NOW, 90);

  assert.deepEqual(await paths(site.site.id), ["/cutoff", "/today", "/yesterday"]);
  assert.equal(await pageviews(site.site.id, "2026-09-04"), 1);
});

test("an existing rollup of 7 pageviews stays 7 and a missing site is filled", async () => {
  const kept = await seedSite(db, "kept.example.com");
  const missing = await seedSite(db, "missing.example.com");
  await addAgentMonth(2026, 8);
  await pool.query(
    `INSERT INTO daily_agent_stats (team_id, site_id, day, agent, category, verification, path, events, pageviews, visits, robots_violations, llms_hits)
     VALUES ($1, $2, '2026-08-15', 'GPTBot', 'training_crawler', 'verified', NULL, 7, 7, 1, 0, 0)`,
    [kept.team.id, kept.site.id],
  );
  await db.insert(agentEvents).values([
    event(kept.team.id, kept.site.id, "2026-08-15T08:00:00Z", "/kept"),
    event(missing.team.id, missing.site.id, "2026-08-15T09:00:00Z", "/missing"),
  ]);

  await deleteExpiredAgentEvents(db, pool, NOW, 90);

  assert.equal(await pageviews(kept.site.id, "2026-08-15"), 7);
  assert.deepEqual(await paths(kept.site.id), []);
  assert.equal(await pageviews(missing.site.id, "2026-08-15"), 1);
  assert.deepEqual(await paths(missing.site.id), []);
});

test("a failed fill keeps that site's events and the month partition", async () => {
  const kept = await seedSite(db, "fail-kept.example.com");
  const blocked = await seedSite(db, "fail-blocked.example.com");
  const month = await addAgentMonth(2026, 8);
  await pool.query(
    `INSERT INTO daily_agent_stats (team_id, site_id, day, agent, category, verification, path, events, pageviews, visits, robots_violations, llms_hits)
     VALUES ($1, $2, '2026-08-20', 'GPTBot', 'training_crawler', 'verified', NULL, 7, 7, 1, 0, 0)`,
    [kept.team.id, kept.site.id],
  );
  await db.insert(agentEvents).values([
    event(kept.team.id, kept.site.id, "2026-08-20T08:00:00Z", "/kept"),
    event(blocked.team.id, blocked.site.id, "2026-08-20T09:00:00Z", "/blocked"),
  ]);
  await pool.query(`
    CREATE OR REPLACE FUNCTION daily_agent_stats_fail() RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'forced site failure';
    END;
    $$ LANGUAGE plpgsql
  `);
  await pool.query(
    "CREATE TRIGGER daily_agent_stats_fail BEFORE INSERT ON daily_agent_stats FOR EACH ROW EXECUTE PROCEDURE daily_agent_stats_fail()",
  );
  try {
    await deleteExpiredAgentEvents(db, pool, NOW, 90);
  } finally {
    await pool.query("DROP TRIGGER IF EXISTS daily_agent_stats_fail ON daily_agent_stats");
    await pool.query("DROP FUNCTION IF EXISTS daily_agent_stats_fail()");
  }

  assert.equal(await pageviews(kept.site.id, "2026-08-20"), 7);
  assert.deepEqual(await paths(kept.site.id), []);
  assert.deepEqual(await paths(blocked.site.id), ["/blocked"]);
  const still = await pool.query("SELECT to_regclass($1) AS t", [`public.${month}`]);
  assert.equal(still.rows[0].t, month);
});

test("an empty expired partition is dropped and the default partition stays", async () => {
  const empty = await addAgentMonth(2020, 1);
  await deleteExpiredAgentEvents(db, pool, NOW, 90);
  const gone = await pool.query("SELECT to_regclass($1) AS t", [`public.${empty}`]);
  assert.equal(gone.rows[0].t, null);
  const fallback = await pool.query("SELECT to_regclass('public.agent_events_default') AS t");
  assert.equal(fallback.rows[0].t, "agent_events_default");
});

test("human rows and ai referrals from before the cutoff stay", async () => {
  const site = await seedSite(db, "others.example.com");
  await db.insert(humanPageviews).values({
    teamId: site.team.id,
    siteId: site.site.id,
    ts: new Date("2026-08-01T00:00:00Z"),
    viewId: "v".repeat(32),
    visitorHash: "h".repeat(32),
    path: "/people",
    device: "desktop",
    browser: "chrome",
    os: "windows",
  });
  await db.insert(humanDaily).values({
    teamId: site.team.id,
    siteId: site.site.id,
    day: "2026-08-01",
    pageviews: 4,
    uniques: 1,
    visits: 1,
    bounces: 0,
    engagedSeconds: 30,
  });
  await db.insert(aiReferrals).values({
    teamId: site.team.id,
    siteId: site.site.id,
    day: "2026-08-01",
    source: "chatgpt",
    landingPath: "/",
    count: 3,
  });

  await deleteExpiredAgentEvents(db, pool, NOW, 90);

  const human = await pool.query("SELECT path FROM human_pageviews WHERE site_id = $1", [site.site.id]);
  assert.equal(human.rows[0].path, "/people");
  const daily = await pool.query("SELECT pageviews FROM human_daily WHERE site_id = $1 AND day = '2026-08-01'", [site.site.id]);
  assert.equal(daily.rows[0].pageviews, 4);
  const referrals = await pool.query("SELECT count FROM ai_referrals WHERE site_id = $1 AND day = '2026-08-01'", [site.site.id]);
  assert.equal(referrals.rows[0].count, 3);
});

test("a held retention lock returns without deleting", async () => {
  const site = await seedSite(db, "busy.example.com");
  await addAgentMonth(2026, 8);
  await pool.query(
    `INSERT INTO daily_agent_stats (team_id, site_id, day, agent, category, verification, path, events, pageviews, visits, robots_violations, llms_hits)
     VALUES ($1, $2, '2026-08-10', 'GPTBot', 'training_crawler', 'verified', NULL, 7, 7, 1, 0, 0)`,
    [site.team.id, site.site.id],
  );
  await db.insert(agentEvents).values(event(site.team.id, site.site.id, "2026-08-10T08:00:00Z", "/busy"));
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [AGENT_RETENTION_LOCK]);
    await deleteExpiredAgentEvents(db, pool, NOW, 90);
    assert.deepEqual(await paths(site.site.id), ["/busy"]);
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [AGENT_RETENTION_LOCK]);
    client.release();
  }
});

test("a busy rollup lock still deletes a day that already has a row", async () => {
  const kept = await seedSite(db, "rollup-kept.example.com");
  const missing = await seedSite(db, "rollup-missing.example.com");
  await addAgentMonth(2026, 8);
  await pool.query(
    `INSERT INTO daily_agent_stats (team_id, site_id, day, agent, category, verification, path, events, pageviews, visits, robots_violations, llms_hits)
     VALUES ($1, $2, '2026-08-11', 'GPTBot', 'training_crawler', 'verified', NULL, 7, 7, 1, 0, 0)`,
    [kept.team.id, kept.site.id],
  );
  await db.insert(agentEvents).values([
    event(kept.team.id, kept.site.id, "2026-08-11T08:00:00Z", "/kept"),
    event(missing.team.id, missing.site.id, "2026-08-11T09:00:00Z", "/missing"),
  ]);
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [AGENT_ROLLUP_LOCK]);
    await deleteExpiredAgentEvents(db, pool, NOW, 90);
    assert.equal(await pageviews(kept.site.id, "2026-08-11"), 7);
    assert.deepEqual(await paths(kept.site.id), []);
    assert.deepEqual(await paths(missing.site.id), ["/missing"]);
    assert.equal(await pageviews(missing.site.id, "2026-08-11"), undefined);
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [AGENT_ROLLUP_LOCK]);
    client.release();
  }
});

test("a delete that throws leaves an empty expired partition in place", async () => {
  const site = await seedSite(db, "delete-fail.example.com");
  const empty = await addAgentMonth(2019, 6);
  await addAgentMonth(2026, 8);
  await pool.query(
    `INSERT INTO daily_agent_stats (team_id, site_id, day, agent, category, verification, path, events, pageviews, visits, robots_violations, llms_hits)
     VALUES ($1, $2, '2026-08-12', 'GPTBot', 'training_crawler', 'verified', NULL, 1, 1, 1, 0, 0)`,
    [site.team.id, site.site.id],
  );
  await db.insert(agentEvents).values(event(site.team.id, site.site.id, "2026-08-12T08:00:00Z", "/boom"));
  await pool.query(`
    CREATE OR REPLACE FUNCTION agent_events_delete_fail() RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'forced delete failure';
    END;
    $$ LANGUAGE plpgsql
  `);
  await pool.query(
    "CREATE TRIGGER agent_events_delete_fail BEFORE DELETE ON agent_events FOR EACH ROW EXECUTE PROCEDURE agent_events_delete_fail()",
  );
  try {
    await deleteExpiredAgentEvents(db, pool, NOW, 90);
    assert.fail("delete should throw");
  } catch (err) {
    assert.match(String(err), /forced delete failure/);
  } finally {
    await pool.query("DROP TRIGGER IF EXISTS agent_events_delete_fail ON agent_events");
    await pool.query("DROP FUNCTION IF EXISTS agent_events_delete_fail()");
  }
  const still = await pool.query("SELECT to_regclass($1) AS t", [`public.${empty}`]);
  assert.equal(still.rows[0].t, empty);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/dashboard/retention.dbtest.ts`

Expected: FAIL because `deleteExpiredAgentEvents` is not exported.

- [ ] **Step 3: Write the minimal implementation**

Replace `src/lib/dashboard/retention.ts` with:

```ts
// src/lib/dashboard/retention.ts
// Deletes raw agent events older than the dashboard retention window.
import type { Pool, PoolClient } from "pg";
import type { Db } from "@/db";
import { partitionUpperBound } from "@/db/partitions";
import { fillAgentDaysBefore } from "./rebuild";

export const AGENT_RETENTION_LOCK = 7_274_004;

const AGENT_PARTITION_NAME = /^agent_events_y\d{4}m\d{2}$/;

export function retentionCutoff(now: Date, retentionDays: number): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - retentionDays));
}

async function withRetentionLock(pool: Pool, body: (client: PoolClient) => Promise<void>): Promise<"done" | "busy"> {
  const client = await pool.connect();
  let held = false;
  try {
    const locked = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_lock($1) AS locked", [
      AGENT_RETENTION_LOCK,
    ]);
    if (!locked.rows[0].locked) return "busy";
    held = true;
    await body(client);
    return "done";
  } finally {
    let destroy: unknown;
    if (held) {
      try {
        await client.query("SELECT pg_advisory_unlock($1)", [AGENT_RETENTION_LOCK]);
      } catch (err) {
        destroy = err;
      }
    }
    if (destroy !== undefined) client.release(destroy instanceof Error ? destroy : true);
    else client.release();
  }
}

async function dropExpiredAgentPartitions(client: PoolClient, cutoff: Date): Promise<void> {
  const children = await client.query<{ name: string }>(
    `SELECT child.relname AS name
     FROM pg_inherits
     JOIN pg_class child ON child.oid = pg_inherits.inhrelid
     JOIN pg_class parent ON parent.oid = pg_inherits.inhparent
     WHERE parent.relname = 'agent_events'`,
  );
  for (const { name } of children.rows) {
    const bound = partitionUpperBound(name);
    if (bound === null || bound.getTime() > cutoff.getTime() || !AGENT_PARTITION_NAME.test(name)) continue;
    try {
      const filled = await client.query<{ filled: boolean }>(`SELECT EXISTS (SELECT 1 FROM ${name}) AS filled`);
      if (filled.rows[0].filled) continue;
      await client.query(`DROP TABLE IF EXISTS ${name}`);
    } catch (err) {
      console.error("agent partition drop failed", name, err);
    }
  }
}

export async function deleteExpiredAgentEvents(db: Db, pool: Pool, now: Date, retentionDays: number): Promise<void> {
  void db;
  const cutoff = retentionCutoff(now, retentionDays);
  const result = await withRetentionLock(pool, async (client) => {
    try {
      const filled = await fillAgentDaysBefore(pool, cutoff);
      if (filled === "busy") console.error("agent retention fill skipped: rollup lock busy");
    } catch (err) {
      console.error("agent retention fill failed", err);
    }
    await client.query(
      `DELETE FROM agent_events e
       WHERE e.ts < $1
         AND EXISTS (
           SELECT 1 FROM daily_agent_stats d
           WHERE d.site_id = e.site_id
             AND d.day = (e.ts AT TIME ZONE 'UTC')::date
         )`,
      [cutoff],
    );
    await dropExpiredAgentPartitions(client, cutoff);
  });
  if (result === "busy") console.error("agent retention skipped: lock busy");
}
```

`db` is unused on purpose. Task 4 passes the startup database in that position, and the signature stays `(db, pool, now, retentionDays)`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/dashboard/retention.dbtest.ts`

Expected: PASS, 8 tests. The forced-delete test throws from the job and still leaves `agent_events_y2019m06` in place.

- [ ] **Step 5: Commit**

```bash
git add src/lib/dashboard/retention.ts src/lib/dashboard/retention.dbtest.ts
git commit -m "$(cat <<'EOF'
feat: delete raw agent events past retention

EOF
)"
```

### Task 4: Run retention at startup and at 01:00 UTC

**Files:**
- Modify: `src/lib/startup.ts`
- Modify: `src/lib/startup.dbtest.ts`

**Interfaces:**
- Consumes: `deleteExpiredAgentEvents(db, pool, now, retentionDays)` and `env().RETENTION_DAYS`. `msUntilUtc(now, 1, 0)` from `src/lib/human/schedule.ts`.
- Produces: `StartupDeps.retain`, optional. The default calls `deleteExpiredAgentEvents(database, pool, now, env().RETENTION_DAYS)`. Startup awaits that call once, logs a throw, then arms the seventh timer. The timer's callback logs a throw and arms the next 01:00.

- [ ] **Step 1: Write the failing test**

In `src/lib/startup.dbtest.ts`, add:

```ts
function assertRetentionDelay(scheduled: { ms: number }[], now: Date) {
  const daily = msUntilUtc(now, 1, 0);
  assert.ok(
    scheduled.some((s) => Math.abs(s.ms - daily) <= SLACK_MS),
    `retention delay near ${daily}, got ${scheduled.map((s) => s.ms).join(",")}`,
  );
}
```

Call `assertRetentionDelay(f.calls.scheduled, now)` beside every `assertAgentDelays`. Change both `scheduled.length` assertions from `6` to `7`.

Add this test:

```ts
test("a thrown retention run still arms seven timers", async () => {
  await storeRangesFor(listAgents);
  const f = fakes([]);
  const now = new Date();
  await startup({
    ...f.deps,
    retain: async () => {
      throw new Error("retention down");
    },
  });
  await settle();
  assert.equal(f.calls.scheduled.length, 7);
  assertHumanDelays(f.calls.scheduled, now);
  assertAgentDelays(f.calls.scheduled, now);
  assertRetentionDelay(f.calls.scheduled, now);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/startup.dbtest.ts`

Expected: FAIL because the scheduled length is 6, or because `retain` is not a startup dependency.

- [ ] **Step 3: Write the minimal implementation**

In `src/lib/startup.ts`, import `deleteExpiredAgentEvents` from `@/lib/dashboard/retention`. Add `retain` to `StartupDeps`:

```ts
retain: (database: Db, pool: Pool, now: Date) => Promise<void>;
```

Inside `startup`, after `const schedule = deps.schedule ?? runLater`:

```ts
const retain =
  deps.retain ??
  ((database: Db, pg: Pool, now: Date) => deleteExpiredAgentEvents(database, pg, now, env().RETENTION_DAYS));
const logRetention = (err: unknown) => console.error("agent retention failed", err);
```

After `armAgentDaily()` and before the ASN load:

```ts
try {
  await retain(database, pg, new Date());
} catch (err) {
  logRetention(err);
}
const armRetention = () =>
  schedule(
    () => void retain(database, pg, new Date()).catch(logRetention).finally(armRetention),
    msUntilUtc(new Date(), 1, 0),
  );
armRetention();
```

The direct call is not passed to `schedule`. The six existing `schedule` calls stay as they are. This block sits above `if (missing.length === 0) return`, so the timer is armed when the IP table is already full.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/startup.dbtest.ts`

Expected: PASS. The two length assertions are 7. A thrown `retain` still records seven delays, and one of them is the next 01:00 UTC.

Then run:

```bash
npx tsx --test src/lib/dashboard/retention.test.ts
npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/dashboard/retention.dbtest.ts src/lib/dashboard/rebuild.dbtest.ts
npx tsc --noEmit
npm test
```

Expected: the retention unit test passes, both database files pass, `tsc` is clean, and `npm test` passes.

- [ ] **Step 5: Commit**

```bash
git add src/lib/startup.ts src/lib/startup.dbtest.ts
git commit -m "$(cat <<'EOF'
feat: run agent retention at startup and at 01:00 UTC

EOF
)"
```
