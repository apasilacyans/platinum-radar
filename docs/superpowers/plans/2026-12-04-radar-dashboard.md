# Radar dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A site owner sees Overview, Agents, Pages, Visits, and Interests for a shared date range, and a share link opens that same site read-only.

**Architecture:** A nightly and hourly rebuild writes `daily_agent_stats` from raw `agent_events`. Overview, Agents, and Pages read only that table. Visits, click lists, and copied-text interests read raw events only when the whole range is inside `RETENTION_DAYS`. Share links store a hash of a 32-character token. The People panel moves onto the same dates and ignores the agent filters.

**Tech Stack:** Next.js 16.5 (App Router), TypeScript, Drizzle ORM 0.45 on `pg`, Postgres 17, zod 4, node:test via tsx, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-04-radar-dashboard-design.md`

**Work repo:** branch `plan-3-dashboard` from `human-analytics`. Do not commit onto `human-analytics` (pull request #2) or `plan-1-foundation` (pull request #1). Use a sibling worktree, not `.worktrees/` inside the checkout.

## Global Constraints

- Dates are UTC days, `YYYY-MM-DD`, inclusive. The default is the last 7 days, today included, the same window as `lastDays(now, 7)`. Presets are 7, 30, and 90 days. A missing or inverted range falls back to the last 7 days. `from` later than today is clamped to today.
- The address carries `from`, `to`, `agent`, `category`, and `verification`. Visits adds `visit`. An unknown filter value is ignored.
- Overview, Agents, Pages, Visits, and Interests apply all three filters. The People panel uses `from` and `to` only.
- A range is inside retention when `from` is on or after the UTC day `RETENTION_DAYS` before today. `RETENTION_DAYS` defaults to 90.
- `daily_agent_stats` grain is `site_id`, `day`, `agent`, `category`, `verification`, `path`. `path` null is the daily total row. Unique indexes use `NULLS NOT DISTINCT`. The primary key is a surrogate id.
- `path` on a rollup row is the pathname only, query and hash dropped, sliced to 2048 characters. Empty becomes `/`.
- `visits` on a path row counts a visit that opened that path. The daily total row holds the distinct visits, so callers must not sum path rows to get a day's visits.
- `max_scroll` is the greatest scroll `depth` among 25, 50, 75, and 100. Null when the group has no scroll event. Null on the daily total row.
- Rebuild deletes that site's rows for that UTC day and inserts them again. One site per transaction. One site failing is logged and skipped. Every site failing throws. Hourly at minute 5 for today. Yesterday at 00:15 UTC, retrying a busy lock three times, 100 ms apart, then logging and skipping. Catch-up at startup rebuilds only a site-day that has raw events and no rollup row.
- Lock id is `AGENT_ROLLUP_LOCK = 7_274_003`. It is not `7_274_002`.
- Raw `agent_events` are not deleted. The weekly email is not sent.
- A share token is 32 `base64url` characters from `randomBytes(24)`. The database stores `hashKey(token)`. Unknown, revoked, and expired tokens return 404 with the same response.
- `expires_at` stays null. A past `expires_at` is already dead.
- Sitemap fetch reuses the public-host refusal. Budget 6 seconds and the first 500 `<loc>` URLs. A failed fetch says "Sitemap could not be read" and the path list still shows. Blind spots are the last 30 UTC days and ignore the dashboard filters.
- Interest match is a whole word of letters and digits, case-insensitive. First topic wins. `plan` does not match `planning` or `platinum`.
- Charts are plain bars. No chart library. UI copy is English.
- Every tenant-owned table carries `team_id`. Every new source file starts with a path comment.
- Do not run `drizzle-kit generate`. Migrations are hand-written SQL plus a journal entry.
- Intake statuses stay `400`, `401`, `403`, `429`, `202`. This plan does not change intake.

## File map

- `src/db/agent-stats.ts` describes `daily_agent_stats`. `drizzle/0003_agent_stats.sql` creates it. `drizzle.config.ts` reads only `schema.ts`, so this file stays out of `drizzle-kit`.
- `src/lib/dashboard/rollup.ts` turns one site's hits into path rows and daily total rows.
- `src/lib/dashboard/rebuild.ts` writes a day under `AGENT_ROLLUP_LOCK`.
- `src/lib/dashboard/range.ts` parses the address and builds links.
- `src/lib/dashboard/overview.ts`, `agents.ts`, `pages.ts`, `visits.ts`, `interests.ts` read the tables.
- `src/lib/sites/sitemap.ts` parses a sitemap and lists blind spots. `src/lib/sites/files.ts` exports the public fetch it already uses.
- `src/lib/share/links.ts` creates, revokes, and resolves a token.
- `src/lib/startup.ts` arms the agent timers beside the human timers.
- `src/components/dashboard/` renders the five pages for both the owner and a share viewer.
- `src/app/sites/[id]/` keeps the owner routes. `src/app/s/[token]/` mirrors them.
- `src/app/api/sites/[id]/share-links/route.ts` creates and lists links. Revoke is `src/app/api/sites/[id]/share-links/[linkId]/route.ts`.

## Review Focus

1. Summing path-row visits would count one visit twice when it opened two paths. The daily total row must say 1. Pinned in Task 2.
2. A range that starts one day before the retention cutoff must show rollup charts and must not list visits or clicks. Pinned in Tasks 5, 8, and 9.
3. A share token is stored only as a hash. Unknown and revoked tokens are the same 404, and the resolved site cannot read another site. Pinned in Task 11.
4. A sitemap whose host resolves to a private address is not fetched. A failed sitemap leaves the path list in place. Pinned in Task 8.
5. The word `plan` is pricing and the word `platinum` is other. Pinned in Task 10.

---

### Task 1: Daily agent stats table

**Files:**
- Create: `src/db/agent-stats.ts`
- Create: `drizzle/0003_agent_stats.sql`
- Modify: `drizzle/meta/_journal.json`
- Copy: `docs/superpowers/specs/2026-12-04-radar-dashboard-design.md` and this plan into the work repo's `docs/superpowers/`
- Test: `src/db/agent-stats.dbtest.ts`

**Interfaces:**
- Produces: `dailyAgentStats` Drizzle table. Columns: `id`, `teamId`, `siteId`, `day` (`date` mode string), `agent`, `category`, `verification`, `path` (nullable text), `events`, `pageviews`, `visits`, `maxScroll` (smallint, nullable), `robotsViolations`, `llmsHits`, `createdAt`.

- [ ] **Step 1: Write the failing test**

```ts
// src/db/agent-stats.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import { freshTestDb } from "@/test/db";

let pool: Pool;

before(async () => {
  ({ pool } = await freshTestDb());
});
after(() => pool.end());

test("daily_agent_stats exists and the null path is unique per group", async () => {
  const reg = await pool.query("SELECT to_regclass('public.daily_agent_stats') AS t");
  assert.equal(reg.rows[0].t, "daily_agent_stats");
  const index = await pool.query(
    "SELECT indexdef FROM pg_indexes WHERE indexname = 'daily_agent_stats_grain'",
  );
  assert.match(index.rows[0].indexdef, /NULLS NOT DISTINCT/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/db/agent-stats.dbtest.ts`

Expected: FAIL because `daily_agent_stats` is missing.

- [ ] **Step 3: Write the migration and the Drizzle table**

`drizzle/0003_agent_stats.sql`:

```sql
-- drizzle/0003_agent_stats.sql
CREATE TABLE daily_agent_stats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  day date NOT NULL,
  agent text NOT NULL,
  category text NOT NULL,
  verification text NOT NULL,
  path text,
  events integer NOT NULL,
  pageviews integer NOT NULL,
  visits integer NOT NULL,
  max_scroll smallint,
  robots_violations integer NOT NULL,
  llms_hits integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX daily_agent_stats_grain ON daily_agent_stats (site_id, day, agent, category, verification, path) NULLS NOT DISTINCT;
```

Append to `drizzle/meta/_journal.json` entries, idx 3, when `1796500000000`, tag `0003_agent_stats`, breakpoints true. Do not add a snapshot.

`src/db/agent-stats.ts` mirrors those columns with `pgTable`. `path` is nullable. `maxScroll` maps to `max_scroll`. File starts with `// src/db/agent-stats.ts`. Do not add the table to `schema.ts`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/db/agent-stats.dbtest.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/db/agent-stats.ts src/db/agent-stats.dbtest.ts drizzle/0003_agent_stats.sql drizzle/meta/_journal.json docs/superpowers/specs/2026-12-04-radar-dashboard-design.md docs/superpowers/plans/2026-12-04-radar-dashboard.md
git commit -m "feat: add the daily agent stats table"
```

---

### Task 2: Roll one day's hits into rows

**Files:**
- Create: `src/lib/dashboard/rollup.ts`
- Test: `src/lib/dashboard/rollup.test.ts`

**Interfaces:**
- Produces: `AgentHit` and `StatRow`. `rollupAgentHits(hits: AgentHit[]): StatRow[]`.
- `AgentHit` is `{ teamId, siteId, ts: Date, visitId, agent, category, verification, type, path, robotsAllowed: boolean | null, isLlms: boolean, depth: number | null }`.
- `StatRow` is `{ teamId, siteId, day, agent, category, verification, path: string | null, events, pageviews, visits, maxScroll: number | null, robotsViolations, llmsHits }`.

- [ ] **Step 1: Write the failing test**

```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test src/lib/dashboard/rollup.test.ts`

Expected: FAIL with `Cannot find module './rollup'`

- [ ] **Step 3: Implement the pure rollup**

Group hits by UTC day (`ts.toISOString().slice(0, 10)`), then by `agent`, `category`, and `verification`. Pathname is `path.split(/[?#]/)[0].slice(0, 2048)` or `"/"` when that is empty. A depth counts only when `type === "scroll"` and the value is 25, 50, 75, or 100. `pageviews` counts `type === "pageview"`. `robotsViolations` counts `robotsAllowed === false`. `llmsHits` counts `isLlms === true`. Each group emits one row per pathname plus one row with `path: null`. Visits are the size of the visit-id set for that group. The null row's visit set is every visit in the agent/category/verification/day group, not the sum of the path sets. `maxScroll` on the null row is null. Sort is not required.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx tsx --test src/lib/dashboard/rollup.test.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/dashboard/rollup.ts src/lib/dashboard/rollup.test.ts
git commit -m "feat: roll agent hits into daily rows"
```

---

### Task 3: Write the rollup and catch up

**Files:**
- Create: `src/lib/dashboard/rebuild.ts`
- Test: `src/lib/dashboard/rebuild.dbtest.ts`

**Interfaces:**
- Consumes: `rollupAgentHits`, `dailyAgentStats`, `agentEvents`. Scroll depth is `raw.data.depth` when it is a number.
- Produces: `AGENT_ROLLUP_LOCK = 7_274_003`. `rebuildAgentDay(db: Db, pool: Pool, day: string): Promise<"rebuilt" | "busy">`. `catchUpAgentRollups(db: Db, pool: Pool, now: Date): Promise<void>`. `finalizeAgentYesterday(db: Db, pool: Pool, now: Date): Promise<void>`.

- [ ] **Step 1: Write the failing test**

Follow `src/lib/human/rebuild.dbtest.ts` for `freshTestDb` and `seedSite`. Insert two `agent_events` rows for one `visit_id` on `/pricing` and `/docs` at `2026-12-04T12:00:00Z`, plus one robots-false `llms` request. Call `rebuildAgentDay` twice. Assert one null-path row with `visits = 1` and `pageviews = 1`, two path rows, and the same `id` set is not required: the second rebuild replaces rows so the counts stay the same and the row count stays 3.

Then insert a stats row for a second site and day with `pageviews = 7` and no events, and events for a third site-day with no stats row. `catchUpAgentRollups` must leave the `7` untouched and insert rows for the third site-day.

Hold `pg_try_advisory_lock(7274003)` on a second client and assert `rebuildAgentDay` returns `"busy"`.

`finalizeAgentYesterday` with the lock held returns without throwing. Use three retries of 100 ms inside the function, so the test may take about 300 ms.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/dashboard/rebuild.dbtest.ts`

Expected: FAIL with `Cannot find module './rebuild'`

- [ ] **Step 3: Implement the writer**

Copy the lock, per-site `BEGIN`/`COMMIT`, and connection-destroy pattern from `src/lib/human/rebuild.ts`. Use `AGENT_ROLLUP_LOCK`. Load hits for `[day, day+1)`:

```sql
SELECT team_id, site_id, ts, visit_id, agent, category, verification, type, path,
       robots_allowed, is_llms, raw
FROM agent_events
WHERE site_id = $1 AND ts >= $2 AND ts < $3
```

Map `depth` from `raw.data.depth`. Delete that site's `daily_agent_stats` for the day, then insert `rollupAgentHits` rows. Sites for `rebuildAgentDay` are the union of `agent_events` in the day and `daily_agent_stats` for the day.

`catchUpAgentRollups` selects distinct `(site_id, utc day)` from `agent_events` where that site-day has no `daily_agent_stats` row, then replaces only those sites. It takes the lock once. A busy lock returns without throwing.

`finalizeAgentYesterday` computes yesterday from `now` and calls `rebuildAgentDay`. On `"busy"`, wait 100 ms and try again, up to 3 attempts, then `console.error` and return.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/dashboard/rebuild.dbtest.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/dashboard/rebuild.ts src/lib/dashboard/rebuild.dbtest.ts
git commit -m "feat: rebuild daily agent stats and catch up missing days"
```

---

### Task 4: Arm the agent timers

**Files:**
- Modify: `src/lib/startup.ts`
- Modify: `src/lib/startup.dbtest.ts`

**Interfaces:**
- Consumes: `rebuildAgentDay`, `catchUpAgentRollups`, `finalizeAgentYesterday`, `msUntilNextHourMinute`, `msUntilUtc`.

- [ ] **Step 1: Write the failing test**

In `src/lib/startup.dbtest.ts`, add `assertAgentDelays`. It requires a second delay of `0`, a second delay within `SLACK_MS` of `msUntilNextHourMinute(now, 5)`, and one delay within `SLACK_MS` of `msUntilUtc(now, 0, 15)`. Change the two `scheduled.length` assertions from `3` to `6`. Call `assertAgentDelays` beside every `assertHumanDelays`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/startup.dbtest.ts`

Expected: FAIL because only three timers are armed and none is 00:15 UTC.

- [ ] **Step 3: Arm the timers**

Next to the human timers in `startup`:

```ts
const logAgent = (err: unknown) => console.error("agent rollup failed", err);
schedule(() => void catchUpAgentRollups(database, pg, new Date()).catch(logAgent), 0);
const armAgentHourly = () =>
  schedule(
    () => void rebuildAgentDay(database, pg, new Date().toISOString().slice(0, 10)).catch(logAgent).finally(armAgentHourly),
    msUntilNextHourMinute(new Date(), 5),
  );
const armAgentDaily = () =>
  schedule(
    () => void finalizeAgentYesterday(database, pg, new Date()).catch(logAgent).finally(armAgentDaily),
    msUntilUtc(new Date(), 0, 15),
  );
armAgentHourly();
armAgentDaily();
```

Do not remove the human timers. Do not delete events.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/startup.dbtest.ts`

Expected: PASS, including the existing human delay assertions.

- [ ] **Step 5: Commit**

```bash
git add src/lib/startup.ts src/lib/startup.dbtest.ts
git commit -m "feat: rebuild agent stats from startup"
```

---

### Task 5: Parse the dashboard address

**Files:**
- Create: `src/lib/dashboard/range.ts`
- Test: `src/lib/dashboard/range.test.ts`

**Interfaces:**
- Consumes: `lastDays` from `src/lib/human/queries.ts`. `CATEGORIES` and `VERIFICATIONS` from `src/db/events.ts`.
- Produces: `DashboardQuery = { from: string; to: string; agent: string | null; category: Category | null; verification: Verification | null; visit: string | null }`. `parseDashboardQuery(params: URLSearchParams, now: Date): DashboardQuery`. `insideRetention(from: string, now: Date, retentionDays: number): boolean`. `dashboardHref(pathname: string, query: DashboardQuery): string`.

- [ ] **Step 1: Write the failing test**

```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test src/lib/dashboard/range.test.ts`

Expected: FAIL with `Cannot find module './range'`

- [ ] **Step 3: Implement the parser**

`parseDashboardQuery` accepts `from` and `to` only when both match `/^\d{4}-\d{2}-\d{2}$/` and `from <= to`. Otherwise use `lastDays(now, 7)`. Clamp `from` and `to` so neither is after today's UTC day. `category` must be one of `CATEGORIES`. `verification` must be one of `VERIFICATIONS`. Empty `agent` and `visit` become null.

`insideRetention` is `from >= addUtcDays(today, -retentionDays)`.

`dashboardHref` writes only the non-null fields. It does not write a null `visit`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx tsx --test src/lib/dashboard/range.test.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/dashboard/range.ts src/lib/dashboard/range.test.ts
git commit -m "feat: parse the dashboard date range and filters"
```

---

### Task 6: Overview queries

**Files:**
- Create: `src/lib/dashboard/overview.ts`
- Test: `src/lib/dashboard/overview.dbtest.ts`

**Interfaces:**
- Consumes: `dailyAgentStats`, `aiReferrals`, `DashboardQuery`.
- Produces: `loadOverview(db: Db, scope: { teamId: string; siteId: string }, query: DashboardQuery): Promise<Overview>`.
- `Overview` is `{ days: { day: string; categories: { category: string; visits: number }[] }[]; agents: { agent: string; visits: number }[]; verification: { verification: string; visits: number }[]; newcomers: string[]; referrals: { source: string; count: number }[] }`. A day in the range with no visits has `categories: []`.

- [ ] **Step 1: Write the failing test**

Seed two daily total rows (`path` null) on `2026-12-04`: GPTBot `training_crawler` `verified` visits 2, and GPTBot `training_crawler` `spoofed` visits 1. Seed an earlier null row for GPTBot on `2026-11-01` so it is not new. Seed a null row for ClaudeBot on `2026-12-04` only. Seed `ai_referrals` `chatgpt` count 4 for that day. Query `from=2026-12-04&to=2026-12-04`.

Assert the `2026-12-04` day lists the training-crawler category with visits 3 (verified plus spoofed). Top agents include both. Verification has verified 2 and spoofed 1. Newcomers is `["ClaudeBot"]` only. Referrals is `[{ source: "chatgpt", count: 4 }]`. A query with `category=search_crawler` still lists ClaudeBot as a newcomer: seed ClaudeBot as `training_crawler` and assert that day's `categories` is empty while `newcomers` still contains ClaudeBot.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/dashboard/overview.dbtest.ts`

Expected: FAIL with `Cannot find module './overview'`

- [ ] **Step 3: Implement the queries**

Days, top agents, and verification read `path is null` rows inside the range, applying agent, category, and verification filters. Sum `visits`. Top agents are 10, ordered by visits then name. Every day from `from` through `to` is an entry in `days`. A day with no matching rows has `categories: []`.

Newcomers: `min(day)` per agent on this site where `path is null`, ignoring category and verification. Keep agents whose min day is inside the range. Apply the agent filter when `query.agent` is set.

Referrals: sum `ai_referrals.count` by source for the site and days. Ignore the three filters.

Scope every query with `teamId` and `siteId`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/dashboard/overview.dbtest.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/dashboard/overview.ts src/lib/dashboard/overview.dbtest.ts
git commit -m "feat: read overview totals from daily agent stats"
```

---

### Task 7: Agent list and history

**Files:**
- Create: `src/lib/dashboard/agents.ts`
- Test: `src/lib/dashboard/agents.dbtest.ts`

**Interfaces:**
- Produces: `loadAgents(db, scope, query): Promise<AgentRow[]>`. `loadAgentHistory(db, scope, agent, query, now, retentionDays): Promise<AgentHistory>`.
- `AgentRow` is `{ agent, visits, pages, firstSeen, lastSeen, verifiedPercent, robotsViolations, llmsHits }`.
- `AgentHistory` is `{ kind: "visits"; visits: { visitId: string; startedAt: Date }[] } | { kind: "days"; days: { day: string; visits: number; pageviews: number }[] }`.

- [ ] **Step 1: Write the failing test**

Seed a null-path row for GPTBot on `2026-12-01` (visits 1, pageviews 1, robots 0, llms 0, verified) and one on `2026-12-04` (visits 2, pageviews 3, robots 1, llms 2, verified) plus a spoofed null row that day (visits 2). Seed two path rows on `2026-12-04` with pageviews greater than 0. Query the list for `2026-12-04` only.

Assert visits 4, pages 2, firstSeen `2026-12-01`, lastSeen `2026-12-04`, verifiedPercent 50, robotsViolations 1, llmsHits 2.

Insert two `agent_events` with the same `visit_id` and one with another id, agent GPTBot, inside `2026-12-04`. `loadAgentHistory` with retention 90 and `now = 2026-12-04` returns `kind: "visits"` and two visit ids, newest first. The same call with `from = 2026-09-04` returns `kind: "days"` and does not include visit ids.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/dashboard/agents.dbtest.ts`

Expected: FAIL with `Cannot find module './agents'`

- [ ] **Step 3: Implement the queries**

`pages` is the count of distinct non-null paths with `pageviews > 0` in the filtered range. `verifiedPercent` is `Math.round(100 * verifiedVisits / visits)` from null-path rows in the range, or 0 when visits are 0. `firstSeen` and `lastSeen` are min and max day for that agent on the site across every null-path row, not only the range. Sort the list by visits descending, then agent name.

History uses `insideRetention(query.from, now, retentionDays)`. Inside: distinct `visit_id` from `agent_events` for that agent and the filters, `ts` in `[from, to+1 day)`, newest `max(ts)` first, limit 100. Outside: null-path rows for that agent grouped by day.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/dashboard/agents.dbtest.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/dashboard/agents.ts src/lib/dashboard/agents.dbtest.ts
git commit -m "feat: list agents and their history"
```

---

### Task 8: Pages, clicks, and blind spots

**Files:**
- Modify: `src/lib/sites/files.ts`
- Create: `src/lib/sites/sitemap.ts`
- Create: `src/lib/dashboard/pages.ts`
- Test: `src/lib/sites/sitemap.test.ts`
- Test: `src/lib/dashboard/pages.dbtest.ts`

**Interfaces:**
- Produces: `fetchPublicText(url: string, fetchImpl?: FetchLike, resolveHost?: ResolveHost): Promise<string | null>`. `parseSitemap(xml: string): { pages: string[]; children: string[] }`. `blindSpots(domain: string, known: Set<string>, fetchImpl, resolveHost, now: Date): Promise<{ paths: string[] } | { error: "unreadable" }>`.
- `loadPages(db, scope, query, now, retentionDays): Promise<PagesReport>`.
- `PagesReport` is `{ paths: { path: string; pageviews: number; agents: { agent: string; pageviews: number }[]; moreAgents: number; averageScroll: number | null; clicks: { selector: string; tag: string; text: string; count: number }[] }[]; clicksNote: "shown" | "older"; blind: { paths: string[] } | { error: "unreadable" } }`.

- [ ] **Step 1: Write the failing tests**

`sitemap.test.ts`: a urlset yields the `<loc>` pathnames. A sitemapindex yields child URLs in `children` and no pages. `blindSpots` with `resolveHost` returning `127.0.0.1` returns `{ error: "unreadable" }` and the `fetchImpl` is not called. A fetch that returns one loc `/secret` and `known` containing `/secret` returns `{ paths: [] }`. A second loc `/missing` is returned. The parser stops at 500 locs.

`pages.dbtest.ts`: two path rows for `/pricing` (GPTBot 3 pageviews, max_scroll 50; ClaudeBot 1 pageview, max_scroll 100) produce pageviews 4, agents GPTBot then ClaudeBot, averageScroll 62.5... Use weights that divide evenly: GPTBot pageviews 3 max 50 and ClaudeBot pageviews 1 max 100, average `(3*50 + 1*100) / 4 = 62.5`. Assert `62.5`. Insert a `click` event with `category = browser_agent` and `raw = { data: { selector: "a.buy", tag: "a", text: "Buy" } }` on `/pricing?q=1`. Inside retention, clicks has that selector and `clicksNote` is `"shown"`. With `from` one day before the cutoff, `clicks` is empty and `clicksNote` is `"older"`. The path row is still present.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx tsx --test src/lib/sites/sitemap.test.ts` and `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/dashboard/pages.dbtest.ts`

Expected: FAIL with module not found

- [ ] **Step 3: Implement**

Export `fetchPublicText` from `files.ts` by returning the text of the existing capped public fetch, or null when that fetch returns null or not ok. Do not follow a private host.

`parseSitemap` reads `<loc>` text. If the document contains `<sitemapindex`, those locs are `children`. Otherwise they are `pages`. `blindSpots` fetches `https://{domain}/sitemap.xml`, follows same-site children until 500 page URLs or 6 seconds from `now`, maps locs to pathnames on that domain, and returns those not in `known`. Any throw or null body is `{ error: "unreadable" }`.

`loadPages` takes the top 100 non-null paths by summed pageviews in the filtered range. Agents are the top 5 by pageviews for that path. `moreAgents` is the count of the rest. `averageScroll` is the pageview-weighted average of non-null `max_scroll`, or null. Do not round it. The 3 and 1 fixture is exactly 62.5. Clicks query `agent_events` with `type = 'click'` and `category = 'browser_agent'` only when `insideRetention` is true, grouping by pathname and `raw->'data'->>'selector'`, keeping 5 per path. `known` for blind spots is every non-null path with `pageviews > 0` on this site in the last 30 UTC days, with no dashboard filters.

- [ ] **Step 4: Run tests to verify they pass**

Run the two commands from Step 2.

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/sites/files.ts src/lib/sites/sitemap.ts src/lib/sites/sitemap.test.ts src/lib/dashboard/pages.ts src/lib/dashboard/pages.dbtest.ts
git commit -m "feat: list agent pages, clicks, and sitemap blind spots"
```

---

### Task 9: Visit timeline

**Files:**
- Create: `src/lib/dashboard/visits.ts`
- Test: `src/lib/dashboard/visits.dbtest.ts`

**Interfaces:**
- Produces: `loadVisits(db, scope, query, now, retentionDays): Promise<VisitReport>`.
- `VisitReport` is `{ kind: "older" } | { kind: "visits"; visitIds: string[]; steps: { ts: Date; elapsedMs: number; type: string; label: string }[] }`.

- [ ] **Step 1: Write the failing test**

Insert three events for visit `v1` at 12:00 pageview `/pricing`, 12:00:05 scroll, 12:00:10 click, and one pageview for `v2` at 13:00. `raw` for the scroll is `{ data: { depth: 50 } }`. `raw` for the click is `{ data: { tag: "a", text: "Buy" } }`. Query the day with `now` inside retention and no `visit`. Assert `visitIds` starts with `v2`, and the open steps are `v2`'s only pageview. Query `visit=v1` and assert labels `"/pricing"`, `"50"`, and `"a Buy"`, with elapsed 0, 5000, and 10000. Query `from` one day before the cutoff and assert `{ kind: "older" }`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/dashboard/visits.dbtest.ts`

Expected: FAIL with `Cannot find module './visits'`

- [ ] **Step 3: Implement**

Outside retention return `{ kind: "older" }`. Inside, select distinct visit ids matching the filters and the range, order by max `ts` descending, limit 100. The open id is `query.visit` when it is in the list, otherwise the first. Steps are `pageview`, `scroll`, `click`, and `copy` for that visit, ordered by `ts` then `id`. `elapsedMs` is `ts - first.ts`. Labels: pageview pathname, scroll `String(depth)`, click `` `${tag} ${text}`.trim() ``, copy the stored text.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/dashboard/visits.dbtest.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/dashboard/visits.ts src/lib/dashboard/visits.dbtest.ts
git commit -m "feat: show one agent visit as a timeline"
```

---

### Task 10: Interest topics

**Files:**
- Create: `src/lib/dashboard/interests.ts`
- Test: `src/lib/dashboard/interests.test.ts`
- Test: `src/lib/dashboard/interests.dbtest.ts`

**Interfaces:**
- Produces: `TOPICS` in the spec order, ending with `other`. `classifyTopic(text: string): (typeof TOPICS)[number]`. `loadInterests(db, scope, query, now, retentionDays): Promise<{ topics: { topic: string; count: number }[]; rawNote: "shown" | "older" }>`.

- [ ] **Step 1: Write the failing tests**

```ts
// src/lib/dashboard/interests.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyTopic } from "./interests";

test("plan is pricing and platinum is other", () => {
  assert.equal(classifyTopic("/pricing"), "pricing");
  assert.equal(classifyTopic("the plan"), "pricing");
  assert.equal(classifyTopic("platinum"), "other");
  assert.equal(classifyTopic("planning"), "other");
  assert.equal(classifyTopic("/contact"), "contact");
});
```

The dbtest seeds a path row `/pricing` with visits 2 and a pageview event whose path is `/x?q=hours` plus a copy event whose `raw.data.text` is `"privacy policy"`. Inside retention, pricing is 2, hours is 1, policies is 1, and `rawNote` is `"shown"`. Outside retention, pricing is still 2, hours and policies are absent, and `rawNote` is `"older"`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx tsx --test src/lib/dashboard/interests.test.ts` and the dbtest command with `--env-file=.env.test`.

Expected: FAIL with module not found

- [ ] **Step 3: Implement**

Words are `text.toLowerCase().split(/[^a-z0-9]+/)`. Topics in order: pricing `price pricing plan billing`; contact `contact support email`; hours `hour hours opening`; location `location address map store`; products `product products shop catalog item`; about `about team company`; policies `privacy terms policy legal`; otherwise `other`.

Path counts sum `visits` of non-null rollup rows in the filtered range. Classify the pathname once. Inside retention, each `copy` event adds one for `raw.data.text`, and each `pageview` adds one for every value of `q`, `s`, `search`, and `query`. Return every topic with count greater than 0, spec order.

- [ ] **Step 4: Run tests to verify they pass**

Run both commands from Step 2.

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/dashboard/interests.ts src/lib/dashboard/interests.test.ts src/lib/dashboard/interests.dbtest.ts
git commit -m "feat: group agent interests by keyword"
```

---

### Task 11: Share links

**Files:**
- Create: `src/lib/share/links.ts`
- Test: `src/lib/share/links.dbtest.ts`
- Create: `src/app/api/sites/[id]/share-links/route.ts`
- Create: `src/app/api/sites/[id]/share-links/[linkId]/route.ts`

**Interfaces:**
- Consumes: `shareLinks`, `hashKey`, `getCurrentUser`, `getSite`.
- Produces: `createShareLink(db, teamId, siteId, appUrl): Promise<{ id: string; url: string; token: string }>`. `revokeShareLink(db, teamId, siteId, id, now: Date): Promise<boolean>`. `resolveShareToken(db, token, now: Date): Promise<{ teamId: string; siteId: string } | null>`. `listShareLinks(db, teamId, siteId): Promise<{ id: string; createdAt: Date; revokedAt: Date | null }[]>`.

Read `node_modules/next/dist/docs/` for route handlers before writing the routes. The human-seen route is the pattern: `params` is a Promise, `connection()` before the cookie read, `getCurrentUser` returns 401 rather than a redirect.

- [ ] **Step 1: Write the failing test**

Create a link. Assert `token` length is 32, the url ends with `/s/${token}`, and the stored `token_hash` equals `hashKey(token)` and is not the token. `resolveShareToken` returns the site. After `revokeShareLink`, resolve returns null. A random token returns null. A row with `expires_at` in the past returns null. Create a second site and assert the first token does not resolve to the second site's id.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/share/links.dbtest.ts`

Expected: FAIL with `Cannot find module './links'`

- [ ] **Step 3: Implement the store and the routes**

Token is `randomBytes(24).toString("base64url")`. Insert `tokenHash: hashKey(token)` and `expiresAt: null`. Resolve hashes the presented token, loads one row, and returns null unless `revokedAt` is null and (`expiresAt` is null or after `now`).

`POST` on the collection creates a link for the signed-in user's site and returns `{ id, url }` once. `GET` returns the list without tokens. `POST` on `[linkId]` revokes. Another team's site is 404. Missing user is 401.

- [ ] **Step 4: Run test to verify it passes**

Run the dbtest from Step 2, then `npx tsc --noEmit`.

Expected: PASS and a clean typecheck

- [ ] **Step 5: Commit**

```bash
git add src/lib/share/links.ts src/lib/share/links.dbtest.ts src/app/api/sites/[id]/share-links/route.ts src/app/api/sites/[id]/share-links/[linkId]/route.ts
git commit -m "feat: create and revoke hashed share links"
```

---

### Task 12: Overview page and shared navigation

**Files:**
- Create: `src/components/dashboard/Nav.tsx`
- Create: `src/components/dashboard/OverviewView.tsx`
- Create: `src/components/dashboard/ShareLinkList.tsx`
- Modify: `src/app/sites/[id]/page.tsx`
- Modify: `src/app/sites/[id]/PeoplePanel.tsx`
- Test: `src/components/dashboard/nav.test.ts`

**Interfaces:**
- Consumes: `loadOverview`, `parseDashboardQuery`, `dashboardHref`, `humanPanel`, `previousWindow`, `listShareLinks`.
- `PeoplePanel` gains `heading: string`. The existing "People (last 7 days)" becomes the heading the caller passes.

- [ ] **Step 1: Write the failing test**

```ts
// src/components/dashboard/nav.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { navLinks } from "./Nav";

test("owner links keep the query and share links have no install route", () => {
  const query = { from: "2026-12-01", to: "2026-12-04", agent: null, category: null, verification: null, visit: null };
  const owner = navLinks("/sites/abc", query);
  assert.equal(owner[0].href, "/sites/abc?from=2026-12-01&to=2026-12-04");
  assert.deepEqual(owner.map((l) => l.label), ["Overview", "Agents", "Pages", "Visits", "Interests"]);
  const share = navLinks("/s/tok", query);
  assert.equal(share[1].href, "/s/tok/agents?from=2026-12-01&to=2026-12-04");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test src/components/dashboard/nav.test.ts`

Expected: FAIL with `Cannot find module './Nav'`

- [ ] **Step 3: Render the overview**

`navLinks(base, query)` returns the five labels. Overview's path is `base`. The others are `${base}/agents`, `${base}/pages`, `${base}/visits`, and `${base}/interests`, each through `dashboardHref`.

`OverviewView` props include `showInstall` and `showShareLinks`. The owner page passes both true. It draws one row per day. Each category with visits greater than 0 is a bar whose width is `visits / maxVisits * 70%`, with the count beside it. Under the chart: top agents, verification shares, newcomer names, and referral sources. Then `PeoplePanel` with `heading={`People (${query.from} to ${query.to})`}`.

The owner page at `src/app/sites/[id]/page.tsx` parses the request URL, loads the overview and `humanPanel` for that range, and keeps the install block. It drops `recentEvents` and the separate referral section. When `panel.seen` is false the owner still sees `InstallWait`. `ShareLinkList` is a client component. Its create button `fetch`es `POST /api/sites/${id}/share-links` and stores the returned `url` in state, rendered once in a readonly input. The list shows created time and a revoke button that `fetch`es `POST /api/sites/${id}/share-links/${linkId}` and then `router.refresh()`. A share viewer does not render `ShareLinkList` or `InstallWait`. Preset links and the two date inputs live in `RangeLinks`, created in this task, so later pages can render it.

Presets are links to `dashboardHref` with `lastDays(now, 7 | 30 | 90)`. Custom from and to are two date inputs that link to the same path.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx tsx --test src/components/dashboard/nav.test.ts` and `npx tsc --noEmit`

Expected: PASS and a clean typecheck

- [ ] **Step 5: Commit**

```bash
git add src/components/dashboard/Nav.tsx src/components/dashboard/nav.test.ts src/components/dashboard/OverviewView.tsx src/components/dashboard/ShareLinkList.tsx src/components/dashboard/RangeLinks.tsx src/app/sites/[id]/page.tsx src/app/sites/[id]/PeoplePanel.tsx
git commit -m "feat: show the agent overview on the site page"
```

---

### Task 13: Agents pages

**Files:**
- Create: `src/components/dashboard/AgentsView.tsx`
- Create: `src/app/sites/[id]/agents/page.tsx`
- Create: `src/app/sites/[id]/agents/[agent]/page.tsx`

**Interfaces:**
- Consumes: `loadAgents`, `loadAgentHistory`, `dashboardHref`, `Nav`.

- [ ] **Step 1: Write the failing test**

There is no new query. The gate is the typecheck plus the Task 7 dbtest, which must still pass. Add one assertion to `nav.test.ts` is already done. This task's failing check is `npx tsc --noEmit` before the pages exist: do not add a fake test. Write the pages, then run the commands in Step 4. The history page's "Older than retention" sentence is the string `loadAgentHistory` already forces by returning `kind: "days"`.

- [ ] **Step 2: Run the existing agent query test**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/dashboard/agents.dbtest.ts`

Expected: PASS before the pages are added. This guards the query the pages call.

- [ ] **Step 3: Render the pages**

`AgentsView` is a table: agent, visits, pages, first seen, last seen, verified percent, robots violations, llms hits. Empty says "No agents in this range." The agent cell links to `dashboardHref(\`${base}/agents/${encodeURIComponent(agent)}\`, query)`.

The history page decodes the agent segment. `kind: "visits"` lists visit ids linking to `dashboardHref(\`${base}/visits\`, { ...query, visit })`. `kind: "days"` lists day, visits, and pageviews, and renders the sentence "Older than retention."

Both pages render `Nav` and `RangeLinks`.

- [ ] **Step 4: Run the typecheck**

Run: `npx tsc --noEmit`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/components/dashboard/AgentsView.tsx src/app/sites/[id]/agents/page.tsx src/app/sites/[id]/agents/[agent]/page.tsx
git commit -m "feat: show the agent list and one agent's history"
```

---

### Task 14: Pages screen

**Files:**
- Create: `src/components/dashboard/PagesView.tsx`
- Create: `src/app/sites/[id]/pages/page.tsx`

**Interfaces:**
- Consumes: `loadPages`, `PagesView` props are `PagesReport`.

- [ ] **Step 1: Rely on the Task 8 dbtest**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/dashboard/pages.dbtest.ts`

Expected: PASS. The page only renders `PagesReport`.

- [ ] **Step 2: Render the page**

The page renders `Nav` and `RangeLinks`. Each path shows pageviews, agent names, `moreAgents` as "and N more" when it is greater than 0, and the average scroll when it is not null. When `clicksNote` is `"older"`, the click area says "Older than retention." Otherwise list selector, tag, text, and count. Blind `{ error: "unreadable" }` says "Sitemap could not be read." A path list renders in both cases. Empty paths say "No agents in this range." The heading for blind spots is "Blind spots (last 30 days)".

- [ ] **Step 3: Typecheck**

Run: `npx tsc --noEmit`

Expected: PASS

- [ ] **Step 4: Commit**

```bash
git add src/components/dashboard/PagesView.tsx src/app/sites/[id]/pages/page.tsx
git commit -m "feat: show pages agents read and sitemap blind spots"
```

---

### Task 15: Visits screen

**Files:**
- Create: `src/components/dashboard/VisitsView.tsx`
- Create: `src/app/sites/[id]/visits/page.tsx`

**Interfaces:**
- Consumes: `loadVisits`.

- [ ] **Step 1: Run the visit query test**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/dashboard/visits.dbtest.ts`

Expected: PASS

- [ ] **Step 2: Render the page**

The page renders `Nav` and `RangeLinks`. `kind: "older"` renders only "Older than retention." Otherwise list `visitIds` as links that set `visit`, and render the open steps as elapsed seconds (`Math.floor(elapsedMs / 1000)`), type, and label.

- [ ] **Step 3: Typecheck and commit**

```bash
npx tsc --noEmit
git add src/components/dashboard/VisitsView.tsx src/app/sites/[id]/visits/page.tsx
git commit -m "feat: show the visit timeline"
```

---

### Task 16: Interests screen

**Files:**
- Create: `src/components/dashboard/InterestsView.tsx`
- Create: `src/app/sites/[id]/interests/page.tsx`

**Interfaces:**
- Consumes: `loadInterests`.

- [ ] **Step 1: Run the interest tests**

Run: `npx tsx --test src/lib/dashboard/interests.test.ts` and the interests dbtest.

Expected: PASS

- [ ] **Step 2: Render the page**

The page renders `Nav` and `RangeLinks`. List topic and count. When `rawNote` is `"older"`, a line says "Older than retention." The topic list still shows path counts.

- [ ] **Step 3: Typecheck and commit**

```bash
npx tsc --noEmit
git add src/components/dashboard/InterestsView.tsx src/app/sites/[id]/interests/page.tsx
git commit -m "feat: show interest topics"
```

---

### Task 17: Share routes

**Files:**
- Create: `src/app/s/[token]/layout.tsx`
- Create: `src/app/s/[token]/page.tsx`
- Create: `src/app/s/[token]/agents/page.tsx`
- Create: `src/app/s/[token]/agents/[agent]/page.tsx`
- Create: `src/app/s/[token]/pages/page.tsx`
- Create: `src/app/s/[token]/visits/page.tsx`
- Create: `src/app/s/[token]/interests/page.tsx`
- Test: `src/lib/share/scope.dbtest.ts`

**Interfaces:**
- Consumes: `resolveShareToken` and the view components from Tasks 12 through 16.
- Produces: no new query. The layout resolves the token or calls `notFound()`.

- [ ] **Step 1: Write the failing test**

`scope.dbtest.ts` creates two sites and a link for the first. Resolve it and pass that scope to `loadOverview` seeded with a rollup row on each site. Assert the overview visits equal only the first site's row. This is the cross-site check. Unknown token is already covered in Task 11.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/share/scope.dbtest.ts`

Expected: FAIL until the test file's imports exist. The loaders already exist, so write the test against them and expect PASS once the seed is right. If it passes immediately, that is the regression guard. Do not weaken it to hide a cross-site row.

- [ ] **Step 3: Add the routes**

`layout.tsx` calls `resolveShareToken(db(), token, new Date())`. Null calls `notFound()`. It renders `Nav` and `RangeLinks` with base `/s/${token}` and no logout form, no site list, and no share-link controls. Each page parses the search params and renders the matching view with the resolved `teamId` and `siteId`. The overview page loads `humanPanel` and passes it to `OverviewView` with `showInstall={false}` and `showShareLinks={false}`. An unseen human site shows `PeoplePanel` with the empty copy "No people in this range." when `seen` is false, not `InstallWait`.

- [ ] **Step 4: Typecheck and run the share tests**

Run: `npx tsc --noEmit` and `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/share/links.dbtest.ts src/lib/share/scope.dbtest.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/app/s src/lib/share/scope.dbtest.ts src/components/dashboard/OverviewView.tsx
git commit -m "feat: open the dashboard from a share link"
```

---

### Task 18: Owner walk-through

**Files:**
- Modify: `e2e/agent.spec.ts` only if a share 404 can be asserted without a browser login. Otherwise create `src/app/s/[token]/not-found.test.ts` is unnecessary.
- Test: extend `src/lib/share/links.dbtest.ts` already covers 404 at the resolver. Add a Playwright check only for the install tag still present on `/login` is out of scope.

**Interfaces:**
- None new.

- [ ] **Step 1: Run the full suites**

```bash
npm test
npm run test:db
npx tsc --noEmit
```

Expected: the new unit tests and dbtests pass, and the previous suites stay green.

- [ ] **Step 2: Fix only failures this plan caused**

A failure in an old startup assertion means Task 4's delay counts drifted. A failure in the human rollup means the agent lock id collided with `7_274_002`. Do not change intake or the snippet.

- [ ] **Step 3: Commit if Step 2 changed files**

```bash
git add -u
git commit -m "fix: keep the dashboard suites green"
```

Skip the commit when Step 2 changed nothing.
