# Radar human analytics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Radar site records cookieless human page views and shows unique visitors, visits, pageviews, bounce rate, visit duration, a human-versus-agent chart, and lists of pages, sources, countries, and devices.

**Architecture:** The existing snippet sends two small beacons to `POST /api/collect` (`human_pageview` on load, `human_leave` on the way out). The handler hashes the visitor with the existing daily salt, drops the IP, and writes a month-partitioned `human_pageviews` row. An hourly rebuild turns those rows into rollup tables. The site page reads only the rollups, except the install screen, which looks for one raw row.

**Tech Stack:** Next.js 16.5 (App Router), TypeScript, Drizzle ORM 0.45 on `pg`, Postgres 17, zod 4, esbuild, node:test via tsx, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-03-radar-human-analytics-design.md`

**Work repo:** `/Users/anttipasila/platinum-radar`. Branch `human-analytics` from `plan-1-foundation`. Do not commit onto `plan-1-foundation` while pull request #1 is open.

**This plan covers the human spec.** Two pieces of Radar are not built yet, so this plan ships without waiting for them:

- Plan 3 builds the overview and share links. Until then the People panel lives on `src/app/sites/[id]/page.tsx`, for the last 7 UTC days compared with the 7 days before. Plan 3 moves the panel under the agent charts, onto the shared date range, and onto share links.
- Plan 4 builds `daily_agent_stats` and the advisory-locked scheduler. Until then the agent bars count `agent_events` of type `pageview` only, and startup arms the human timers itself. The rebuild already takes the advisory lock Plan 4 will share. Plan 4 calls `rebuildHumanDay` and `finalizeHumanYesterday` instead of growing a second scheduler.

## Global Constraints

- `HUMAN_ANALYTICS` defaults to `on`. `off` discards human beacons with `202`.
- `sites.human_analytics` is boolean, not null, default true. The server drops the beacon when it is false. The cached `/a.js` cannot know the per-site switch. The site cache TTL is 60 seconds, so a toggle takes at most that long.
- Snippet gzip cap is 5120 bytes. No cookies, no `localStorage`, no `sessionStorage`, no canvas or font fingerprint. Failures are silent. Beacons are not retried.
- The install tag stays `<script async src="{APP_URL}/a.js" data-site="pk_..."></script>`.
- A human page view is sent only when `HUMAN_ANALYTICS` is on and the static score is below `DETECTION_THRESHOLD`. Crossing the threshold later sends `human_leave` with `verdict: "agent"` and then no further human beacons.
- `viewId` is 32 lowercase hex characters. `path` is at most 2048 characters. Each UTM field is at most 200. `referrerHost` is a hostname, at most 253, or null. `engagedSeconds` is an integer from 0 to 1800.
- Visitor hash is `visitId(salt, siteId, ip, userAgent)` from `src/lib/ingest/visit.ts`. The IP is never written.
- A registry user agent, or an IP inside any published vendor range, stores no human row. The beacon is not copied into `agent_events`.
- A second page view with the same `site_id` and `viewId` is ignored. `verdict: "agent"` deletes the rows. An unknown `viewId` returns `202` and changes nothing.
- A visit continues while the gap since the previous page view from the same hash is under 30 minutes. A gap of 30 minutes or more starts a new visit. A visit that crosses midnight is two visits.
- A bounce is a visit with one page view whose `engaged_seconds` is null or under 10.
- Uniques are distinct hashes per UTC day. A range sums the days.
- Top 100 paths, and top 100 referrer-and-UTM pairs, plus one `is_other` row for the rest. Direct traffic is a real source row (`is_other` false, both hosts null). `human_daily.pageviews` counts every page view.
- A human month partition is dropped once its exclusive upper bound is 60 days old or older. The default partition is never dropped. Rollup rows stay.
- Rebuild deletes that site's rows for that UTC day and inserts them again. Jobs: hourly at minute 5 for the current day, daily at 00:20 UTC for yesterday then the drop, and a startup catch-up.
- Intake statuses stay `400`, `401`, `403`, `429`, `202`.
- Every tenant-owned table carries `team_id`. Every new source file starts with a path comment. UI copy is English.
- Do not run `drizzle-kit generate`. Migrations in this repo are hand-written SQL plus a journal entry.

## File map

- `src/lib/env.ts` parses `HUMAN_ANALYTICS`. `src/app/a.js/route.ts` writes it into the snippet config.
- `src/db/schema.ts` gains `sites.humanAnalytics`. `src/db/human.ts` is the Drizzle description of the human tables. `drizzle/0002_human.sql` creates them.
- `src/db/partitions.ts` creates and drops `human_pageviews` partitions.
- `src/lib/human/ua.ts` parses a user agent into device, browser, and OS families.
- `src/lib/human/page.ts` is the pure referrer, UTM, and path cleanup shared by the handler.
- `src/lib/ingest/schema.ts` parses the two new beacon kinds.
- `src/lib/human/store.ts` inserts a page view and applies a leave.
- `src/lib/ingest/handler.ts` accepts the beacons.
- `src/lib/human/rollup.ts` turns one day's hits into rollup rows. `src/lib/human/rebuild.ts` writes them and drops old partitions.
- `src/lib/startup.ts` arms the timers.
- `snippet/src/human.ts` and `snippet/src/engaged.ts` build the beacon. `snippet/src/session.ts` decides when to send it.
- `src/lib/human/queries.ts` reads the rollups for the panel. `src/app/sites/[id]/page.tsx` renders it. `src/app/api/sites/[id]/human-seen/route.ts` answers the install poll.

## Review Focus

1. A browser that claims `GPTBot`, or connects from an IP inside a vendor range, must not leave a human row. Pinned in Task 7.
2. `verdict: "agent"` must delete the row, and a leave for a view that was never stored must not create one. Pinned in Task 6.
3. A 29-minute gap is one visit and a 30-minute gap is two. A page view with no leave is a bounce. Pinned in Task 8.
4. The 101st page is `is_other`, direct traffic is not, and rebuilding a day twice does not double the totals. Pinned in Tasks 8 and 9.
5. The human beacon body has no IP, and a headless Playwright run ends with no `human_pageviews` row. Pinned in Tasks 7 and 15.

---

### Task 1: Environment flag and served snippet config

**Files:**
- Modify: `src/lib/env.ts`
- Modify: `src/lib/env.test.ts`
- Modify: `src/app/a.js/route.ts`
- Copy: `docs/superpowers/specs/2026-12-03-radar-human-analytics-design.md` and this plan into `docs/superpowers/`

**Interfaces:**
- Produces: `Env.HUMAN_ANALYTICS: "on" | "off"`, default `"on"`. The object written into `/a.js` gains `humanAnalytics: boolean`.

- [ ] **Step 1: Write the failing test**

Add to `src/lib/env.test.ts`:

```ts
test("human analytics defaults to on and rejects unknown values", () => {
  assert.equal(parseEnv(base).HUMAN_ANALYTICS, "on");
  assert.equal(parseEnv({ ...base, HUMAN_ANALYTICS: "off" }).HUMAN_ANALYTICS, "off");
  assert.throws(() => parseEnv({ ...base, HUMAN_ANALYTICS: "yes" }));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test src/lib/env.test.ts`

Expected: FAIL because `HUMAN_ANALYTICS` is missing from the parsed env.

- [ ] **Step 3: Write the minimal implementation**

In `src/lib/env.ts`, next to `AI_REFERRALS`:

```ts
HUMAN_ANALYTICS: z.enum(["on", "off"]).default("on"),
```

In `src/app/a.js/route.ts`, add `humanAnalytics: e.HUMAN_ANALYTICS === "on"` to the config object.

Copy the spec and this plan:

```bash
mkdir -p docs/superpowers/specs docs/superpowers/plans
cp ../platinum2026/docs/superpowers/specs/2026-12-03-radar-human-analytics-design.md docs/superpowers/specs/
cp ../platinum2026/docs/superpowers/specs/2026-12-02-platinum-radar-design.md docs/superpowers/specs/
cp ../platinum2026/docs/superpowers/plans/2026-12-03-radar-human-analytics.md docs/superpowers/plans/
```

Add `HUMAN_ANALYTICS=on` to `.env.example` beside `AI_REFERRALS`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx tsx --test src/lib/env.test.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/env.ts src/lib/env.test.ts src/app/a.js/route.ts .env.example docs/superpowers
git commit -m "feat: add the HUMAN_ANALYTICS switch"
```

---

### Task 2: Per-site switch

**Files:**
- Modify: `src/db/schema.ts`
- Modify: `src/lib/ingest/enrich.ts`
- Modify: `src/lib/ingest/site-cache.ts`
- Create: `drizzle/0002_human.sql` (the column only; Task 3 appends the tables to this file)
- Modify: `drizzle/meta/_journal.json`

**Interfaces:**
- Produces: `sites.humanAnalytics: boolean`, not null, default true. `SiteContext` gains `humanAnalytics: boolean`. `toSiteContext` copies `row.humanAnalytics`.

- [ ] **Step 1: Write the failing test**

Add to `src/lib/ingest/site-cache.test.ts` (create the file if the existing tests live only beside the handler; the function is pure):

```ts
// src/lib/ingest/site-cache.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { toSiteContext } from "./site-cache";

test("the site context carries the human analytics switch", () => {
  const ctx = toSiteContext({
    id: "s",
    teamId: "t",
    domain: "example.com",
    robotsTxt: null,
    llmsPaths: [],
    humanAnalytics: false,
  } as never);
  assert.equal(ctx.humanAnalytics, false);
});
```

If `site-cache.test.ts` already exists, append the test instead of replacing the file.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test src/lib/ingest/site-cache.test.ts`

Expected: FAIL because `humanAnalytics` is not on the context.

- [ ] **Step 3: Write the minimal implementation**

In `src/db/schema.ts`, inside `sites`, after `reportRecipients`:

```ts
humanAnalytics: boolean("human_analytics").notNull().default(true),
```

Add `boolean` to the drizzle-orm import.

In `src/lib/ingest/enrich.ts`, add `humanAnalytics: boolean` to `SiteContext`.

In `toSiteContext`:

```ts
humanAnalytics: row.humanAnalytics,
```

Create `drizzle/0002_human.sql`:

```sql
-- drizzle/0002_human.sql
ALTER TABLE "sites" ADD COLUMN "human_analytics" boolean DEFAULT true NOT NULL;
```

Append to `drizzle/meta/_journal.json` entries:

```json
{
  "idx": 2,
  "version": "7",
  "when": 1796350000000,
  "tag": "0002_human",
  "breakpoints": true
}
```

Do not edit the snapshots. `createSite` omits the column and the database default applies.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx tsx --test src/lib/ingest/site-cache.test.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/db/schema.ts src/lib/ingest/enrich.ts src/lib/ingest/site-cache.ts src/lib/ingest/site-cache.test.ts drizzle/0002_human.sql drizzle/meta/_journal.json
git commit -m "feat: store a per-site human analytics switch"
```

---

### Task 3: Human tables and month partitions

**Files:**
- Create: `src/db/human.ts`
- Modify: `drizzle/0002_human.sql`
- Modify: `src/db/partitions.ts`
- Modify: `src/db/partitions.test.ts`
- Modify: `src/lib/startup.ts` so boot creates the human partitions too
- Test: `src/db/partitions.dbtest.ts`

**Interfaces:**
- Produces: tables `human_pageviews` (partitioned by `ts`), `human_daily`, `human_daily_pages`, `human_daily_sources`, `human_daily_countries`, `human_daily_devices`.
- Produces: `monthPartitions(now: Date, ahead?: number, table?: string): MonthPartition[]` with `table` defaulting to `"agent_events"`. `ensureHumanPartitions(db: Db, now: Date): Promise<void>`. `partitionUpperBound(name: string): Date | null`. `HUMAN_RAW_DAYS = 60`.

- [ ] **Step 1: Write the failing test**

Add to `src/db/partitions.test.ts`:

```ts
import { monthPartitions, partitionUpperBound, HUMAN_RAW_DAYS } from "./partitions";

test("human partitions use the human table name and the same month bounds", () => {
  const agent = monthPartitions(new Date("2026-12-03T00:00:00Z"), 0);
  const human = monthPartitions(new Date("2026-12-03T00:00:00Z"), 0, "human_pageviews");
  assert.equal(human[0].name, "human_pageviews_y2026m12");
  assert.equal(human[0].from, agent[0].from);
  assert.equal(human[0].to, agent[0].to);
  assert.equal(HUMAN_RAW_DAYS, 60);
  assert.equal(partitionUpperBound("human_pageviews_y2026m09")?.toISOString(), "2026-10-01T00:00:00.000Z");
  assert.equal(partitionUpperBound("human_pageviews_default"), null);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test src/db/partitions.test.ts`

Expected: FAIL because the third argument and `partitionUpperBound` do not exist.

- [ ] **Step 3: Write the minimal implementation**

Change `monthPartitions` so the name is `` `${table}_y${year}m${month}` `` and the third parameter defaults to `"agent_events"`. Existing callers stay valid.

```ts
export const HUMAN_RAW_DAYS = 60;

export function partitionUpperBound(name: string): Date | null {
  const match = name.match(/_y(\d{4})m(\d{2})$/);
  if (!match) return null;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]), 1));
}
```

`ensureHumanPartitions` is `ensurePartitions` with the table name `human_pageviews`. Give `ensurePartitions` an optional table argument rather than copying the loop. Default the table to `agent_events`.

Call `ensureHumanPartitions` from `startup` immediately after `ensurePartitions`.

`src/db/human.ts`:

```ts
// src/db/human.ts
// Created by drizzle/0002_human.sql. The partitioned table is not in schema.ts,
// so drizzle-kit does not try to manage it.
import { boolean, date, integer, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const humanPageviews = pgTable("human_pageviews", {
  id: uuid("id").notNull().defaultRandom(),
  teamId: uuid("team_id").notNull(),
  siteId: uuid("site_id").notNull(),
  ts: timestamp("ts", { withTimezone: true }).notNull(),
  viewId: text("view_id").notNull(),
  visitorHash: text("visitor_hash").notNull(),
  path: text("path").notNull(),
  referrerHost: text("referrer_host"),
  utmSource: text("utm_source"),
  utmMedium: text("utm_medium"),
  utmCampaign: text("utm_campaign"),
  country: text("country"),
  device: text("device").notNull(),
  browser: text("browser").notNull(),
  os: text("os").notNull(),
  engagedSeconds: integer("engaged_seconds"),
  createdAt: createdAt(),
});

export const humanDaily = pgTable(
  "human_daily",
  {
    teamId: uuid("team_id").notNull(),
    siteId: uuid("site_id").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    pageviews: integer("pageviews").notNull(),
    uniques: integer("uniques").notNull(),
    visits: integer("visits").notNull(),
    bounces: integer("bounces").notNull(),
    engagedSeconds: integer("engaged_seconds").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.siteId, t.day] })],
);

export const humanDailyPages = pgTable("human_daily_pages", {
  id: uuid("id").primaryKey().defaultRandom(),
  teamId: uuid("team_id").notNull(),
  siteId: uuid("site_id").notNull(),
  day: date("day", { mode: "string" }).notNull(),
  path: text("path"),
  isOther: boolean("is_other").notNull().default(false),
  pageviews: integer("pageviews").notNull(),
  createdAt: createdAt(),
});

export const humanDailySources = pgTable("human_daily_sources", {
  id: uuid("id").primaryKey().defaultRandom(),
  teamId: uuid("team_id").notNull(),
  siteId: uuid("site_id").notNull(),
  day: date("day", { mode: "string" }).notNull(),
  referrerHost: text("referrer_host"),
  utmSource: text("utm_source"),
  isOther: boolean("is_other").notNull().default(false),
  pageviews: integer("pageviews").notNull(),
  createdAt: createdAt(),
});

export const humanDailyCountries = pgTable("human_daily_countries", {
  id: uuid("id").primaryKey().defaultRandom(),
  teamId: uuid("team_id").notNull(),
  siteId: uuid("site_id").notNull(),
  day: date("day", { mode: "string" }).notNull(),
  country: text("country"),
  pageviews: integer("pageviews").notNull(),
  createdAt: createdAt(),
});

export const humanDailyDevices = pgTable("human_daily_devices", {
  id: uuid("id").primaryKey().defaultRandom(),
  teamId: uuid("team_id").notNull(),
  siteId: uuid("site_id").notNull(),
  day: date("day", { mode: "string" }).notNull(),
  device: text("device").notNull(),
  browser: text("browser").notNull(),
  os: text("os").notNull(),
  pageviews: integer("pageviews").notNull(),
  createdAt: createdAt(),
});
```

`human_daily` keeps the primary key `(site_id, day)`. The four breakdown tables use a surrogate `id`. Their unique indexes, including `NULLS NOT DISTINCT`, live only in the SQL below. Do not import `primaryKey` in `src/db/human.ts` unless `human_daily` uses it. It does.

Append to `drizzle/0002_human.sql`, with `--> statement-breakpoint` between statements:

```sql
CREATE TABLE human_pageviews (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  ts timestamptz NOT NULL,
  view_id text NOT NULL,
  visitor_hash text NOT NULL,
  path text NOT NULL,
  referrer_host text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  country text,
  device text NOT NULL,
  browser text NOT NULL,
  os text NOT NULL,
  engaged_seconds integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id, ts)
) PARTITION BY RANGE (ts);
--> statement-breakpoint
CREATE TABLE human_pageviews_default PARTITION OF human_pageviews DEFAULT;
--> statement-breakpoint
CREATE INDEX human_pageviews_site_ts ON human_pageviews (site_id, ts);
--> statement-breakpoint
CREATE INDEX human_pageviews_site_view ON human_pageviews (site_id, view_id);
--> statement-breakpoint
CREATE INDEX human_pageviews_site_hash_ts ON human_pageviews (site_id, visitor_hash, ts);
--> statement-breakpoint
CREATE TABLE human_daily (
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  day date NOT NULL,
  pageviews integer NOT NULL,
  uniques integer NOT NULL,
  visits integer NOT NULL,
  bounces integer NOT NULL,
  engaged_seconds integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (site_id, day)
);
--> statement-breakpoint
CREATE TABLE human_daily_pages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  day date NOT NULL,
  path text,
  is_other boolean NOT NULL DEFAULT false,
  pageviews integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX human_daily_pages_key ON human_daily_pages (site_id, day, is_other, path) NULLS NOT DISTINCT;
--> statement-breakpoint
CREATE TABLE human_daily_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  day date NOT NULL,
  referrer_host text,
  utm_source text,
  is_other boolean NOT NULL DEFAULT false,
  pageviews integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX human_daily_sources_key ON human_daily_sources (site_id, day, is_other, referrer_host, utm_source) NULLS NOT DISTINCT;
--> statement-breakpoint
CREATE TABLE human_daily_countries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  day date NOT NULL,
  country text,
  pageviews integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX human_daily_countries_key ON human_daily_countries (site_id, day, country) NULLS NOT DISTINCT;
--> statement-breakpoint
CREATE TABLE human_daily_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  day date NOT NULL,
  device text NOT NULL,
  browser text NOT NULL,
  os text NOT NULL,
  pageviews integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (site_id, day, device, browser, os)
);
```

Remove the unused `primaryKey` import from `src/db/human.ts` if nothing else uses it. `human_daily` keeps its primary key. The four breakdown tables use a surrogate `id` because a primary key cannot include nulls. The unique indexes live only in the SQL.

`src/test/db.ts` `freshTestDb` must also call `ensureHumanPartitions`.

Add a dbtest in `src/db/partitions.dbtest.ts` that runs `ensureHumanPartitions` and asserts `to_regclass('public.human_pageviews_y…')` for the current month.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx tsx --test src/db/partitions.test.ts && npx tsx --env-file=.env.test --test --test-concurrency=1 src/db/partitions.dbtest.ts`

Expected: PASS. The startup dbtest still passes because `ensureHumanPartitions` is called with the test's database.

- [ ] **Step 5: Commit**

```bash
git add src/db/human.ts src/db/partitions.ts src/db/partitions.test.ts src/db/partitions.dbtest.ts src/lib/startup.ts src/test/db.ts drizzle/0002_human.sql
git commit -m "feat: add partitioned human pageviews and rollup tables"
```

---

### Task 4: User-agent families

**Files:**
- Create: `src/lib/human/ua.ts`
- Test: `src/lib/human/ua.test.ts`

**Interfaces:**
- Produces: `parseUserAgent(ua: string | null | undefined): { device: "desktop" | "mobile" | "tablet" | "other"; browser: "chrome" | "safari" | "firefox" | "edge" | "other"; os: "windows" | "macos" | "ios" | "android" | "linux" | "other" }`

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/human/ua.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseUserAgent } from "./ua";

test("parses the common families and nothing else", () => {
  assert.deepEqual(parseUserAgent("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36"), {
    device: "desktop",
    browser: "chrome",
    os: "windows",
  });
  assert.equal(parseUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile Safari/604.1").device, "mobile");
  assert.equal(parseUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile Safari/604.1").os, "ios");
  assert.equal(parseUserAgent("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) Version/17.0 Mobile Safari/604.1").device, "tablet");
  assert.equal(parseUserAgent("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36").os, "android");
  assert.equal(parseUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15").browser, "safari");
  assert.equal(parseUserAgent("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0").browser, "edge");
  assert.equal(parseUserAgent("Mozilla/5.0 (X11; Linux x86_64; rv:120.0) Gecko/20100101 Firefox/120.0").browser, "firefox");
  assert.deepEqual(parseUserAgent(""), { device: "other", browser: "other", os: "other" });
  assert.deepEqual(parseUserAgent(null), { device: "other", browser: "other", os: "other" });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test src/lib/human/ua.test.ts`

Expected: FAIL with "cannot find module".

- [ ] **Step 3: Write the minimal implementation**

```ts
// src/lib/human/ua.ts
export type DeviceFamily = "desktop" | "mobile" | "tablet" | "other";
export type BrowserFamily = "chrome" | "safari" | "firefox" | "edge" | "other";
export type OsFamily = "windows" | "macos" | "ios" | "android" | "linux" | "other";

export type UserAgentFamily = { device: DeviceFamily; browser: BrowserFamily; os: OsFamily };

const OTHER: UserAgentFamily = { device: "other", browser: "other", os: "other" };

export function parseUserAgent(ua: string | null | undefined): UserAgentFamily {
  const text = (ua ?? "").trim();
  if (!text) return OTHER;
  const os: OsFamily = /iPhone|iPad|iPod/.test(text)
    ? "ios"
    : /Android/.test(text)
      ? "android"
      : /Windows/.test(text)
        ? "windows"
        : /Mac OS X/.test(text)
          ? "macos"
          : /Linux/.test(text)
            ? "linux"
            : "other";
  const device: DeviceFamily = /iPad|Tablet/.test(text) ? "tablet" : /Mobile|Android/.test(text) ? "mobile" : "desktop";
  const browser: BrowserFamily = /Edg\//.test(text)
    ? "edge"
    : /Chrome\/|CriOS\//.test(text)
      ? "chrome"
      : /Firefox\/|FxiOS\//.test(text)
        ? "firefox"
        : /Safari\//.test(text)
          ? "safari"
          : "other";
  return { device, browser, os };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx tsx --test src/lib/human/ua.test.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/human/ua.ts src/lib/human/ua.test.ts
git commit -m "feat: parse human user agents into device families"
```

---

### Task 5: Beacon schemas

**Files:**
- Modify: `src/lib/ingest/schema.ts`
- Modify: `src/lib/ingest/schema.test.ts`
- Create: `src/lib/human/page.ts`
- Test: `src/lib/human/page.test.ts`

**Interfaces:**
- Produces: `humanPageviewSchema` and `humanLeaveSchema`, both members of `collectBodySchema`. Types `HumanPageview` and `HumanLeave`.
- Produces: `cleanPath(path: string): string`, `cleanHost(host: string | null): string | null`, `cleanUtm(value: string | null): string | null`. `cleanPath` keeps the pathname, drops a query or hash, and slices to 2048. `cleanHost` lowercases a hostname and returns null for an empty or invalid host. `cleanUtm` trims, slices to 200, and returns null when empty.

- [ ] **Step 1: Write the failing tests**

Append to `src/lib/ingest/schema.test.ts`:

```ts
test("a human page view and a leave parse, and a short view id does not", () => {
  const viewId = "a".repeat(32);
  const pageview = collectBodySchema.parse({
    kind: "human_pageview",
    key: "pk_abcdefghijklmnopqrstuvwx",
    viewId,
    path: "/pricing",
    referrerHost: "chatgpt.com",
    utmSource: "chatgpt",
    utmMedium: null,
    utmCampaign: null,
  });
  assert.equal(pageview.kind, "human_pageview");
  const leave = collectBodySchema.parse({
    kind: "human_leave",
    key: "pk_abcdefghijklmnopqrstuvwx",
    viewId,
    engagedSeconds: 12,
    verdict: "human",
  });
  assert.equal(leave.kind, "human_leave");
  assert.equal(
    collectBodySchema.safeParse({ kind: "human_pageview", key: "pk_abcdefghijklmnopqrstuvwx", viewId: "short", path: "/", referrerHost: null, utmSource: null, utmMedium: null, utmCampaign: null }).success,
    false,
  );
  assert.equal(
    collectBodySchema.safeParse({ kind: "human_leave", key: "pk_abcdefghijklmnopqrstuvwx", viewId, engagedSeconds: 1801, verdict: "human" }).success,
    false,
  );
});
```

```ts
// src/lib/human/page.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanHost, cleanPath, cleanUtm } from "./page";

test("path, host, and utm are trimmed to the stored shape", () => {
  assert.equal(cleanPath("/pricing?q=secret#top"), "/pricing");
  assert.equal(cleanPath(""), "/");
  assert.equal(cleanHost("ChatGPT.com."), "chatgpt.com");
  assert.equal(cleanHost(""), null);
  assert.equal(cleanHost("not a host"), null);
  assert.equal(cleanUtm("  chatgpt  "), "chatgpt");
  assert.equal(cleanUtm(""), null);
  assert.equal(cleanUtm("x".repeat(250))?.length, 200);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx tsx --test src/lib/ingest/schema.test.ts src/lib/human/page.test.ts`

Expected: FAIL because the kinds and helpers are missing.

- [ ] **Step 3: Write the minimal implementation**

Add the schemas and include them in the discriminated union:

```ts
const viewId = z.string().regex(/^[0-9a-f]{32}$/);
const host = z.string().max(253).nullable();
const utm = z.string().max(200).nullable();

export const humanPageviewSchema = z.object({
  kind: z.literal("human_pageview"),
  key: publicKey,
  viewId,
  path,
  referrerHost: host,
  utmSource: utm,
  utmMedium: utm,
  utmCampaign: utm,
});

export const humanLeaveSchema = z.object({
  kind: z.literal("human_leave"),
  key: publicKey,
  viewId,
  engagedSeconds: z.number().int().min(0).max(1800),
  verdict: z.enum(["human", "agent"]),
});

export const collectBodySchema = z.discriminatedUnion("kind", [
  snippetBatchSchema,
  aiReferralSchema,
  serverBatchSchema,
  humanPageviewSchema,
  humanLeaveSchema,
]);

export type HumanPageview = z.infer<typeof humanPageviewSchema>;
export type HumanLeave = z.infer<typeof humanLeaveSchema>;
```

```ts
// src/lib/human/page.ts
export function cleanPath(path: string): string {
  const bare = (path.split(/[?#]/)[0] || "/").slice(0, 2048);
  return bare.startsWith("/") ? bare : `/${bare}`;
}

export function cleanHost(host: string | null): string | null {
  if (!host) return null;
  const value = host.trim().toLowerCase().replace(/\.$/, "");
  if (!/^[a-z0-9.-]+$/.test(value) || value.length > 253 || !value.includes(".")) return null;
  return value;
}

export function cleanUtm(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim().slice(0, 200);
  return trimmed.length > 0 ? trimmed : null;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx tsx --test src/lib/ingest/schema.test.ts src/lib/human/page.test.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/ingest/schema.ts src/lib/ingest/schema.test.ts src/lib/human/page.ts src/lib/human/page.test.ts
git commit -m "feat: parse human pageview and leave beacons"
```

---

### Task 6: Store a page view and apply a leave

**Files:**
- Create: `src/lib/human/store.ts`
- Test: `src/lib/human/store.dbtest.ts`

**Interfaces:**
- Consumes: `humanPageviews` from `src/db/human.ts`. `visitId` is already computed by the caller.
- Produces: `insertHumanPageview(db: Db, row: HumanInsert): Promise<"inserted" | "duplicate">`. `applyHumanLeave(db: Db, input: { siteId: string; viewId: string; engagedSeconds: number; verdict: "human" | "agent" }): Promise<"updated" | "deleted" | "missing">`.
- `HumanInsert` is `{ teamId, siteId, ts: Date, viewId, visitorHash, path, referrerHost, utmSource, utmMedium, utmCampaign, country, device, browser, os }`. No IP field exists on the type.

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/human/store.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { freshTestDb, seedSite } from "@/test/db";
import { applyHumanLeave, insertHumanPageview } from "./store";

let db: Db;
let pool: Pool;
let siteId: string;
let teamId: string;

before(async () => {
  ({ db, pool } = await freshTestDb());
  const seeded = await seedSite(db, "example.com");
  siteId = seeded.site.id;
  teamId = seeded.team.id;
});
after(() => pool.end());

const row = (viewId: string) => ({
  teamId,
  siteId,
  ts: new Date("2026-12-03T12:00:00Z"),
  viewId,
  visitorHash: "h".repeat(32),
  path: "/pricing",
  referrerHost: null,
  utmSource: null,
  utmMedium: null,
  utmCampaign: null,
  country: "DE",
  device: "desktop",
  browser: "chrome",
  os: "windows",
});

test("a page view is stored once, a leave fills engaged time, and an agent leave deletes it", async () => {
  const viewId = "a".repeat(32);
  assert.equal(await insertHumanPageview(db, row(viewId)), "inserted");
  assert.equal(await insertHumanPageview(db, row(viewId)), "duplicate");
  const stored = await pool.query("SELECT engaged_seconds, visitor_hash FROM human_pageviews WHERE site_id = $1", [siteId]);
  assert.equal(stored.rows.length, 1);
  assert.equal(stored.rows[0].engaged_seconds, null);
  assert.equal(JSON.stringify(stored.rows[0]).includes("81."), false);

  assert.equal(await applyHumanLeave(db, { siteId, viewId, engagedSeconds: 12, verdict: "human" }), "updated");
  const engaged = await pool.query("SELECT engaged_seconds FROM human_pageviews WHERE view_id = $1", [viewId]);
  assert.equal(engaged.rows[0].engaged_seconds, 12);

  assert.equal(await applyHumanLeave(db, { siteId, viewId, engagedSeconds: 1, verdict: "agent" }), "deleted");
  const left = await pool.query("SELECT count(*)::int AS n FROM human_pageviews WHERE site_id = $1", [siteId]);
  assert.equal(left.rows[0].n, 0);
  assert.equal(await applyHumanLeave(db, { siteId, viewId: "b".repeat(32), engagedSeconds: 1, verdict: "human" }), "missing");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/human/store.dbtest.ts`

Expected: FAIL with "cannot find module".

- [ ] **Step 3: Write the minimal implementation**

```ts
// src/lib/human/store.ts
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { humanPageviews } from "@/db/human";

export type HumanInsert = {
  teamId: string;
  siteId: string;
  ts: Date;
  viewId: string;
  visitorHash: string;
  path: string;
  referrerHost: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  country: string | null;
  device: string;
  browser: string;
  os: string;
};

export async function insertHumanPageview(db: Db, row: HumanInsert): Promise<"inserted" | "duplicate"> {
  const inserted = await db.execute(sql`
    INSERT INTO human_pageviews (
      team_id, site_id, ts, view_id, visitor_hash, path, referrer_host,
      utm_source, utm_medium, utm_campaign, country, device, browser, os
    )
    SELECT ${row.teamId}, ${row.siteId}, ${row.ts}, ${row.viewId}, ${row.visitorHash}, ${row.path},
      ${row.referrerHost}, ${row.utmSource}, ${row.utmMedium}, ${row.utmCampaign}, ${row.country},
      ${row.device}, ${row.browser}, ${row.os}
    WHERE NOT EXISTS (
      SELECT 1 FROM human_pageviews WHERE site_id = ${row.siteId} AND view_id = ${row.viewId}
    )
    RETURNING id
  `);
  return inserted.rows.length > 0 ? "inserted" : "duplicate";
}

export async function applyHumanLeave(
  db: Db,
  input: { siteId: string; viewId: string; engagedSeconds: number; verdict: "human" | "agent" },
): Promise<"updated" | "deleted" | "missing"> {
  const where = and(eq(humanPageviews.siteId, input.siteId), eq(humanPageviews.viewId, input.viewId));
  if (input.verdict === "agent") {
    const removed = await db.delete(humanPageviews).where(where).returning({ id: humanPageviews.id });
    return removed.length > 0 ? "deleted" : "missing";
  }
  const updated = await db
    .update(humanPageviews)
    .set({ engagedSeconds: input.engagedSeconds })
    .where(where)
    .returning({ id: humanPageviews.id });
  return updated.length > 0 ? "updated" : "missing";
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/human/store.dbtest.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/human/store.ts src/lib/human/store.dbtest.ts
git commit -m "feat: insert human pageviews and apply leave beacons"
```

---

### Task 7: Accept the beacons in intake

**Files:**
- Modify: `src/lib/ingest/handler.ts`
- Modify: `src/lib/ingest/handler.dbtest.ts`
- Modify: `src/lib/ingest/deps.ts` if it builds the config object

**Interfaces:**
- Consumes: `insertHumanPageview`, `applyHumanLeave`, `parseUserAgent`, `cleanPath`, `cleanHost`, `cleanUtm`, `visitId`, `identifyAgent`, `RangeIndex.containsAny`, `SiteContext.humanAnalytics`.
- Produces: `IngestDeps.config` gains `humanAnalytics: boolean`. A `human_pageview` or `human_leave` follows the public-key origin check and the `pk` rate bucket, then returns `202`.

- [ ] **Step 1: Write the failing test**

In `handler.dbtest.ts`, add `humanAnalytics: true` to the `config` inside `deps()`. Append:

```ts
const human = {
  kind: "human_pageview" as const,
  key: site.publicKey,
  viewId: "a".repeat(32),
  path: "/pricing?q=secret",
  referrerHost: "ChatGPT.com",
  utmSource: "chatgpt",
  utmMedium: null,
  utmCampaign: null,
};

test("a human page view stores a hash and no IP, and a leave updates it", async () => {
  const origin = { origin: "https://example.com", "x-forwarded-for": "81.17.42.9", "user-agent": "Mozilla/5.0 Chrome/120.0.0.0" };
  const res = await handleCollect(post(human, origin), deps());
  assert.equal(res.status, 202);
  const stored = await pool.query("SELECT path, referrer_host, country, device, visitor_hash FROM human_pageviews");
  assert.equal(stored.rows[0].path, "/pricing");
  assert.equal(stored.rows[0].referrer_host, "chatgpt.com");
  assert.equal(stored.rows[0].country, "DE");
  assert.equal(stored.rows[0].device, "desktop");
  assert.equal(stored.rows[0].visitor_hash.length, 32);
  const dumped = JSON.stringify(stored.rows[0]);
  assert.equal(dumped.includes("81.17.42.9"), false);

  const leave = await handleCollect(
    post({ kind: "human_leave", key: site.publicKey, viewId: human.viewId, engagedSeconds: 9, verdict: "human" }, origin),
    deps(),
  );
  assert.equal(leave.status, 202);
  const engaged = await pool.query("SELECT engaged_seconds FROM human_pageviews");
  assert.equal(engaged.rows[0].engaged_seconds, 9);
});

test("a registry user agent and a vendor IP store no human row", async () => {
  const origin = { origin: "https://example.com" };
  const bot = await handleCollect(post(human, { ...origin, "user-agent": "GPTBot/1.2" }), deps());
  assert.equal(bot.status, 202);
  const vendor = await handleCollect(
    post({ ...human, viewId: "b".repeat(32) }, { ...origin, "x-forwarded-for": "20.171.206.5", "user-agent": "Mozilla/5.0" }),
    deps(),
  );
  assert.equal(vendor.status, 202);
  const n = await pool.query("SELECT count(*)::int AS n FROM human_pageviews");
  assert.equal(n.rows[0].n, 0);
  const agents = await pool.query("SELECT count(*)::int AS n FROM agent_events");
  assert.equal(agents.rows[0].n, 0);
});

test("human analytics off accepts the beacon and writes nothing", async () => {
  const res = await handleCollect(
    post(human, { origin: "https://example.com" }),
    deps({ config: { threshold: 70, aiReferrals: true, humanAnalytics: false } }),
  );
  assert.equal(res.status, 202);
  const n = await pool.query("SELECT count(*)::int AS n FROM human_pageviews");
  assert.equal(n.rows[0].n, 0);
});

test("an unknown leave is 202 and writes nothing", async () => {
  const res = await handleCollect(
    post(
      { kind: "human_leave", key: site.publicKey, viewId: "c".repeat(32), engagedSeconds: 3, verdict: "human" },
      { origin: "https://example.com" },
    ),
    deps(),
  );
  assert.equal(res.status, 202);
  const n = await pool.query("SELECT count(*)::int AS n FROM human_pageviews");
  assert.equal(n.rows[0].n, 0);
});
```

`beforeEach` must also run `DELETE FROM human_pageviews`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/ingest/handler.dbtest.ts`

Expected: FAIL because the new kinds are not handled. Existing tests fail until `config.humanAnalytics` is added, so add the field in `deps()` before running, then confirm the new tests fail on status or row count.

- [ ] **Step 3: Write the minimal implementation**

Add `humanAnalytics: boolean` to `IngestDeps["config"]`. Set it from `env().HUMAN_ANALYTICS === "on"` wherever the handler deps are built (`src/lib/ingest/deps.ts`).

After the `ai_referral` branch and before the score check:

```ts
if (body.kind === "human_pageview" || body.kind === "human_leave") {
  if (!deps.config.humanAnalytics || !site.humanAnalytics) return reply(202, { accepted: 0 }, origin);
  if (body.kind === "human_leave") {
    await applyHumanLeave(deps.db, {
      siteId: site.id,
      viewId: body.viewId,
      engagedSeconds: body.engagedSeconds,
      verdict: body.verdict,
    });
    return reply(202, { accepted: 1 }, origin);
  }
  const ip = clientIp(req.headers);
  const userAgent = req.headers.get("user-agent") ?? "";
  const ranges = await deps.ranges();
  if (identifyAgent(userAgent) || (ip !== null && ranges.containsAny(ip))) return reply(202, { accepted: 0 }, origin);
  const salt = await deps.salt(now);
  const family = parseUserAgent(userAgent);
  const country = ip ? (deps.asn()(ip)?.country ?? null) : null;
  await deps.ensurePartitions(now);
  await insertHumanPageview(deps.db, {
    teamId: site.teamId,
    siteId: site.id,
    ts: now,
    viewId: body.viewId,
    visitorHash: visitId(salt, site.id, ip ?? "", userAgent),
    path: cleanPath(body.path),
    referrerHost: cleanHost(body.referrerHost),
    utmSource: cleanUtm(body.utmSource),
    utmMedium: cleanUtm(body.utmMedium),
    utmCampaign: cleanUtm(body.utmCampaign),
    country,
    ...family,
  });
  return reply(202, { accepted: 1 }, origin);
}
```

`ensurePartitions` today creates agent partitions. Pass a deps function that creates both, or call `ensureHumanPartitions` here as well. The human insert must not land in `human_pageviews_default` for the current month. Call `ensureHumanPartitions(deps.db, now)` before the insert. The handler's existing `ensurePartitions` dep stays responsible for agent events.

Check `clientIp`'s return type and use its actual nullability. Do not log the IP.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/ingest/handler.dbtest.ts`

Expected: PASS, including the existing agent and referral tests.

- [ ] **Step 5: Commit**

```bash
git add src/lib/ingest/handler.ts src/lib/ingest/handler.dbtest.ts src/lib/ingest/deps.ts
git commit -m "feat: accept human pageview and leave beacons"
```

---

### Task 8: Roll up one day in memory

**Files:**
- Create: `src/lib/human/rollup.ts`
- Test: `src/lib/human/rollup.test.ts`

**Interfaces:**
- Produces: `rollupHits(hits: HumanHit[]): HumanRollup`.
- `HumanHit` is `{ ts: Date; visitorHash: string; path: string; referrerHost: string | null; utmSource: string | null; country: string | null; device: string; browser: string; os: string; engagedSeconds: number | null }`.
- `HumanRollup` is `{ daily: { pageviews: number; uniques: number; visits: number; bounces: number; engagedSeconds: number }; pages: Breakdown[]; sources: SourceRow[]; countries: { country: string | null; pageviews: number }[]; devices: { device: string; browser: string; os: string; pageviews: number }[] }`.
- `Breakdown` is `{ path: string | null; isOther: boolean; pageviews: number }`. `SourceRow` is `{ referrerHost: string | null; utmSource: string | null; isOther: boolean; pageviews: number }`.
- An empty hit list returns `daily` all zeros and empty arrays. Callers skip writing a day with `pageviews === 0`.

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/human/rollup.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { rollupHits, type HumanHit } from "./rollup";

const t0 = new Date("2026-12-03T10:00:00Z");
const hit = (over: Partial<HumanHit> = {}): HumanHit => ({
  ts: t0,
  visitorHash: "h".repeat(32),
  path: "/",
  referrerHost: null,
  utmSource: null,
  country: "DE",
  device: "desktop",
  browser: "chrome",
  os: "windows",
  engagedSeconds: 30,
  ...over,
});

test("twenty minutes is one visit and thirty minutes is two, and a missing leave bounces", () => {
  const one = rollupHits([
    hit(),
    hit({ ts: new Date(t0.getTime() + 20 * 60 * 1000), path: "/pricing" }),
  ]);
  assert.equal(one.daily.visits, 1);
  assert.equal(one.daily.bounces, 0);
  assert.equal(one.daily.uniques, 1);
  assert.equal(one.daily.pageviews, 2);

  const split = rollupHits([
    hit({ engagedSeconds: null }),
    hit({ ts: new Date(t0.getTime() + 30 * 60 * 1000), engagedSeconds: null }),
  ]);
  assert.equal(split.daily.visits, 2);
  assert.equal(split.daily.bounces, 2);
});

test("the 101st page is other, direct traffic stays its own row, and the total counts every view", () => {
  const hits = Array.from({ length: 150 }, (_, i) =>
    hit({
      visitorHash: `h${i}`.padEnd(32, "x"),
      path: `/p/${i % 120}`,
      referrerHost: i === 0 ? null : `ref${i % 5}.example`,
      utmSource: null,
      engagedSeconds: 30,
    }),
  );
  const rollup = rollupHits(hits);
  assert.equal(rollup.daily.pageviews, 150);
  assert.equal(rollup.pages.filter((p) => !p.isOther).length, 100);
  assert.equal(rollup.pages.find((p) => p.isOther)?.pageviews, 150 - rollup.pages.filter((p) => !p.isOther).reduce((s, p) => s + p.pageviews, 0));
  const direct = rollupHits([hit({ referrerHost: null, utmSource: null })]);
  assert.equal(direct.sources.length, 1);
  assert.equal(direct.sources[0].isOther, false);
  assert.equal(direct.sources[0].referrerHost, null);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test src/lib/human/rollup.test.ts`

Expected: FAIL with "cannot find module".

- [ ] **Step 3: Write the minimal implementation**

Sort hits by `visitorHash` then `ts`. Walk each hash. A gap of `30 * 60 * 1000` milliseconds or more starts a new visit. A visit with one hit and `engagedSeconds` null or under 10 is a bounce. Sum `engagedSeconds` with null as 0.

Group pages by path and sources by `${referrerHost}\0${utmSource}`. Sort each group by pageviews descending, then by the key ascending. Keep 100. Sum the rest into one `isOther: true` row with null path or null hosts. Omit the other row when nothing remains. Countries and devices keep every group. Uniques are the size of the hash set.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx tsx --test src/lib/human/rollup.test.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/human/rollup.ts src/lib/human/rollup.test.ts
git commit -m "feat: roll human hits into daily totals"
```

---

### Task 9: Write the rollup and drop old partitions

**Files:**
- Create: `src/lib/human/rebuild.ts`
- Test: `src/lib/human/rebuild.dbtest.ts`

**Interfaces:**
- Consumes: `rollupHits`, `humanPageviews`, the rollup tables, `partitionUpperBound`, `HUMAN_RAW_DAYS`.
- Produces: `HUMAN_ROLLUP_LOCK = 7_274_002`. `rebuildHumanDay(db: Db, pool: Pool, day: string): Promise<"rebuilt" | "busy">`. `finalizeHumanYesterday(db: Db, pool: Pool, now: Date): Promise<void>`. `catchUpHumanRollups(db: Db, pool: Pool, now: Date): Promise<void>`. `dropExpiredHumanPartitions(db: Db, now: Date): Promise<string[]>`.
- `day` is `YYYY-MM-DD`. The rebuild covers `[day, next day)` in UTC. It locks with `pg_try_advisory_lock`. A lock already held returns `"busy"` and writes nothing. It rebuilds only sites that have raw rows that day or a `human_daily` row that day.

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/human/rebuild.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { freshTestDb, seedSite } from "@/test/db";
import { insertHumanPageview } from "./store";
import { HUMAN_ROLLUP_LOCK, dropExpiredHumanPartitions, rebuildHumanDay } from "./rebuild";

let db: Db;
let pool: Pool;
let siteId: string;
let teamId: string;

before(async () => {
  ({ db, pool } = await freshTestDb());
  const seeded = await seedSite(db);
  siteId = seeded.site.id;
  teamId = seeded.team.id;
});
after(() => pool.end());

test("rebuilding a day twice keeps the total, and a held lock does nothing", async () => {
  for (let i = 0; i < 2; i++) {
    await insertHumanPageview(db, {
      teamId,
      siteId,
      ts: new Date(`2026-12-03T10:0${i}:00Z`),
      viewId: `${i}`.padEnd(32, "a"),
      visitorHash: "h".repeat(32),
      path: "/",
      referrerHost: null,
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
      country: "DE",
      device: "desktop",
      browser: "chrome",
      os: "windows",
    });
  }
  assert.equal(await rebuildHumanDay(db, pool, "2026-12-03"), "rebuilt");
  assert.equal(await rebuildHumanDay(db, pool, "2026-12-03"), "rebuilt");
  const daily = await pool.query("SELECT pageviews, visits FROM human_daily WHERE site_id = $1", [siteId]);
  assert.equal(daily.rows.length, 1);
  assert.equal(daily.rows[0].pageviews, 2);
  assert.equal(daily.rows[0].visits, 1);

  const client = await pool.connect();
  await client.query("SELECT pg_advisory_lock($1)", [HUMAN_ROLLUP_LOCK]);
  try {
    assert.equal(await rebuildHumanDay(db, pool, "2026-12-03"), "busy");
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [HUMAN_ROLLUP_LOCK]);
    client.release();
  }
  const still = await pool.query("SELECT pageviews FROM human_daily WHERE site_id = $1", [siteId]);
  assert.equal(still.rows[0].pageviews, 2);
});

test("a partition whose upper bound is 60 days old is dropped and yesterday's rollup remains", async () => {
  await pool.query(
    "CREATE TABLE human_pageviews_y2020m01 PARTITION OF human_pageviews FOR VALUES FROM ('2020-01-01T00:00:00Z') TO ('2020-02-01T00:00:00Z')",
  );
  const dropped = await dropExpiredHumanPartitions(db, new Date("2026-12-03T00:30:00Z"));
  assert.equal(dropped.includes("human_pageviews_y2020m01"), true);
  const gone = await pool.query("SELECT to_regclass('public.human_pageviews_y2020m01') AS t");
  assert.equal(gone.rows[0].t, null);
  const daily = await pool.query("SELECT pageviews FROM human_daily WHERE site_id = $1", [siteId]);
  assert.equal(daily.rows[0].pageviews, 2);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/human/rebuild.dbtest.ts`

Expected: FAIL with "cannot find module".

- [ ] **Step 3: Write the minimal implementation**

`rebuildHumanDay` takes one client from `pool` and keeps it for the whole call:

```ts
const client = await pool.connect();
try {
  const locked = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_lock($1) AS locked", [HUMAN_ROLLUP_LOCK]);
  if (!locked.rows[0].locked) return "busy";
  // Select the site ids, then for each site BEGIN, replace that site's rows, COMMIT.
  // On a site error, ROLLBACK that site, log it, and continue with the next site.
  return "rebuilt";
} finally {
  await client.query("SELECT pg_advisory_unlock($1)", [HUMAN_ROLLUP_LOCK]).catch(() => {});
  client.release();
}
```

The session-level lock is what the dbtest holds on a second client. A transactional lock would release before the test could observe `"busy"`.

Inside the transaction, for the day:

```sql
SELECT DISTINCT site_id FROM human_pageviews
WHERE ts >= $start AND ts < $end
UNION
SELECT site_id FROM human_daily WHERE day = $day
```

For each site, delete that day's rows from all five rollup tables, select the raw hits, call `rollupHits`, and insert. Skip the insert when `pageviews` is 0. Carry `team_id` from the first raw row, or from the deleted `human_daily` row when the raw rows are gone.

`dropExpiredHumanPartitions` lists child tables of `human_pageviews` from `pg_inherits`, keeps names for which `partitionUpperBound` is null, and drops the rest whose bound is `<= now - 60 days`. Quote the name with `quote_ident` via a parameter, or reject any name that is not `human_pageviews_yYYYYmMM` before interpolating it. Return the dropped names.

`finalizeHumanYesterday` rebuilds the previous UTC day, then drops partitions. `catchUpHumanRollups` rebuilds today, and rebuilds each older day that still has raw rows and no `human_daily` row.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/human/rebuild.dbtest.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/human/rebuild.ts src/lib/human/rebuild.dbtest.ts
git commit -m "feat: rebuild human rollups and drop expired partitions"
```

---

### Task 10: Arm the timers at startup

**Files:**
- Modify: `src/lib/startup.ts`
- Modify: `src/lib/startup.dbtest.ts`
- Create: `src/lib/human/schedule.ts`
- Test: `src/lib/human/schedule.test.ts`

**Interfaces:**
- Produces: `msUntilNextHourMinute(now: Date, minute: number): number` and `msUntilUtc(now: Date, hour: number, minute: number): number`. Both are greater than 0 and at most 24 hours. The hourly timer uses the first. The daily timer uses the second.
- Consumes: `rebuildHumanDay`, `finalizeHumanYesterday`, `catchUpHumanRollups`.
- Startup calls the existing `schedule` hook three more times: catch-up at 0 ms, the hourly rebuild at the delay until the next minute 5, and yesterday's finalize at the delay until 00:20 UTC. Each of those callbacks reschedules itself one interval later. The test double does not fire them.

- [ ] **Step 1: Write the failing test**

```ts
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
```

In `startup.dbtest.ts`, the test that expects `scheduled.length === 1` must instead assert that the IP retry is still scheduled, and that three human delays are scheduled: `0`, the minute-5 delay, and the 00:20 delay. Import `msUntilUtc` and compare against `new Date()` taken just before `startup`. Allow one second of slack.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test src/lib/human/schedule.test.ts`

Expected: FAIL with "cannot find module".

- [ ] **Step 3: Write the minimal implementation**

```ts
// src/lib/human/schedule.ts
export function msUntilNextHourMinute(now: Date, minute: number): number {
  const next = new Date(now);
  next.setUTCMinutes(minute, 0, 0);
  if (next.getTime() <= now.getTime()) next.setUTCHours(next.getUTCHours() + 1);
  return next.getTime() - now.getTime();
}

export function msUntilUtc(now: Date, hour: number, minute: number): number {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour, minute, 0, 0));
  if (next.getTime() <= now.getTime()) next.setUTCDate(next.getUTCDate() + 1);
  return next.getTime() - now.getTime();
}
```

In `startup`, after partitions:

```ts
const database = deps.database ?? db();
const pg = deps.pool ?? pool();
const hourly = () => rebuildHumanDay(database, pg, new Date().toISOString().slice(0, 10));
const daily = () => finalizeHumanYesterday(database, pg, new Date());
schedule(() => void catchUpHumanRollups(database, pg, new Date()).catch(logHuman), 0);
const armHourly = () => schedule(() => void hourly().catch(logHuman).finally(armHourly), msUntilNextHourMinute(new Date(), 5));
const armDaily = () => schedule(() => void daily().catch(logHuman).finally(armDaily), msUntilUtc(new Date(), 0, 20));
armHourly();
armDaily();
```

`logHuman` is `(err: unknown) => console.error("human rollup failed", err)`. A thrown job does not stop the next schedule. `schedule` in production is `setTimeout(...).unref()`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx tsx --test src/lib/human/schedule.test.ts && npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/startup.dbtest.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/human/schedule.ts src/lib/human/schedule.test.ts src/lib/startup.ts src/lib/startup.dbtest.ts
git commit -m "feat: rebuild human rollups from startup"
```

---

### Task 11: Send the human beacons from the snippet

**Files:**
- Create: `snippet/src/human.ts`
- Create: `snippet/src/engaged.ts`
- Modify: `snippet/src/types.ts`
- Modify: `snippet/src/session.ts`
- Modify: `snippet/src/session.test.ts`
- Modify: `snippet/src/index.ts`
- Test: `snippet/src/human.test.ts`, `snippet/src/engaged.test.ts`

**Interfaces:**
- Produces: `referrerHost(referrer: string): string | null`, `utmFields(href: string): { utmSource: string | null; utmMedium: string | null; utmCampaign: string | null }`, `createViewId(random: () => number): string`.
- Produces: `createEngagedTimer(now: () => number): { show(): void; hide(): void; seconds(): number }`. `seconds` is an integer from 0 to 1800.
- `Config` gains `humanAnalytics: boolean`. `SessionOptions` gains `human: { viewId: string; path: string; referrerHost: string | null; utmSource: string | null; utmMedium: string | null; utmCampaign: string | null; engagedSeconds: () => number } | null`.
- When `config.humanAnalytics` is true, `human` is non-null, and the initial state is not `"agent"`, the constructor sends one `human_pageview`. Becoming an agent sends `human_leave` with `verdict: "agent"` before the agent flush. Becoming human sends `human_leave` with `verdict: "human"` and then the existing `ai_referral`.

- [ ] **Step 1: Write the failing tests**

```ts
// snippet/src/human.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { createViewId, referrerHost, utmFields } from "./human";

test("the beacon fields stay anonymous", () => {
  assert.equal(referrerHost("https://chatGPT.com/path?q=secret"), "chatgpt.com");
  assert.equal(referrerHost(""), null);
  assert.deepEqual(utmFields("https://example.com/pricing?utm_source=chatgpt&utm_medium=ai&utm_campaign=dec&q=secret"), {
    utmSource: "chatgpt",
    utmMedium: "ai",
    utmCampaign: "dec",
  });
  assert.equal(createViewId(() => 0).length, 32);
  assert.match(createViewId(() => 0), /^[0-9a-f]{32}$/);
});
```

```ts
// snippet/src/engaged.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { createEngagedTimer } from "./engaged";

test("only visible time counts, and it caps at 1800 seconds", () => {
  let now = 0;
  const timer = createEngagedTimer(() => now);
  timer.show();
  now = 12_500;
  timer.hide();
  now = 50_000;
  assert.equal(timer.seconds(), 12);
  now = 2_000_000_000;
  timer.show();
  assert.equal(timer.seconds(), 1800);
});
```

Update `setup()` in `session.test.ts` so `config` includes `humanAnalytics: false` and `human: null`. Existing tests stay valid with the flag off.

Append:

```ts
test("a human sends a page view on load and a leave when the watch ends", () => {
  const { session, sent, fireTimer } = setup({
    config: { endpoint: "https://radar.test/api/collect", threshold: 70, aiReferrals: true, humanAnalytics: true },
    aiSource: "chatgpt",
    human: {
      viewId: "a".repeat(32),
      path: "/menu",
      referrerHost: "chatgpt.com",
      utmSource: "chatgpt",
      utmMedium: null,
      utmCampaign: null,
      engagedSeconds: () => 4,
    },
  });
  assert.equal(session.state(), "watching");
  assert.equal(sent[0].kind, "human_pageview");
  assert.equal(JSON.stringify(sent[0]).includes("fingerprint"), false);
  fireTimer();
  assert.deepEqual(
    sent.map((body) => body.kind),
    ["human_pageview", "human_leave", "ai_referral"],
  );
  assert.equal(sent[1].verdict, "human");
  assert.equal(sent[1].engagedSeconds, 4);
});

test("a score already over the threshold sends no human beacon", () => {
  const { sent } = setup({
    staticScore: 100,
    config: { endpoint: "https://radar.test/api/collect", threshold: 70, aiReferrals: false, humanAnalytics: true },
    human: {
      viewId: "a".repeat(32),
      path: "/",
      referrerHost: null,
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
      engagedSeconds: () => 1,
    },
  });
  assert.equal(sent.length, 0);
});

test("crossing the threshold sends an agent leave and then the agent batch", () => {
  const { session, sent } = setup({
    staticScore: 50,
    config: { endpoint: "https://radar.test/api/collect", threshold: 70, aiReferrals: false, humanAnalytics: true },
    human: {
      viewId: "a".repeat(32),
      path: "/",
      referrerHost: null,
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
      engagedSeconds: () => 8,
    },
  });
  session.push(ev());
  session.updateBehaviour(25, { clickWithoutPointer: true });
  assert.deepEqual(
    sent.map((body) => body.kind),
    ["human_pageview", "human_leave", "snippet"],
  );
  assert.equal(sent[1].verdict, "agent");
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx tsx --test snippet/src/human.test.ts snippet/src/engaged.test.ts snippet/src/session.test.ts`

Expected: FAIL on the new files and the new session tests. The old session tests pass once `humanAnalytics: false` is in the setup.

- [ ] **Step 3: Write the minimal implementation**

`createViewId` reads 16 bytes from the injected random function. In `index.ts` the random function fills a `Uint8Array(16)` from `crypto.getRandomValues` and the helper maps bytes to hex. Keep `Math.random` out of the production path. The test injects `() => 0`.

`referrerHost` uses `new URL(referrer).hostname` and returns null when the URL throws or the host is empty. `utmFields` reads the three parameters and slices each to 200.

`createEngagedTimer` starts hidden. `show` records the start. `hide` adds the elapsed time. `seconds` includes the open interval when visible, floors to seconds, and clamps to 0..1800.

In `createSession`, send the page view once from the constructor when the flag, the human payload, and a non-agent state all hold. Remember that it was sent. `becomeHuman` sends the leave before the referral. The threshold branch in `updateBehaviour` sends the agent leave before `flush`. Neither leave sends twice.

`index.ts` builds `human` only when `config.humanAnalytics` is true. It listens to `visibilitychange` through `safe`, calls `show` and `hide`, and passes `timer.seconds` as `engagedSeconds`. `pagehide` already calls `session.end()` through the existing collect path. Confirm that path and do not add a second end call.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx tsx --test snippet/src/human.test.ts snippet/src/engaged.test.ts snippet/src/session.test.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add snippet/src/human.ts snippet/src/human.test.ts snippet/src/engaged.ts snippet/src/engaged.test.ts snippet/src/types.ts snippet/src/session.ts snippet/src/session.test.ts snippet/src/index.ts
git commit -m "feat: send anonymous human pageview and leave beacons"
```

---

### Task 12: Raise the snippet budget to 5 KB

**Files:**
- Modify: `scripts/build-snippet.mjs`

**Interfaces:**
- Consumes: the snippet from Task 11.
- Produces: `GZIP_BUDGET = 5120`. The build fails when the gzipped bundle is larger.

- [ ] **Step 1: Write the failing check**

Change `GZIP_BUDGET` from `4096` to `5120` only after measuring. First run the build at the old cap so the new size is visible.

- [ ] **Step 2: Run the build**

Run: `npm run snippet:build`

Expected: the log line prints the gzipped size. If it is above 5120, stop and shrink the new snippet code. Do not raise the cap again. If it is 5120 or under, set `GZIP_BUDGET = 5120`.

- [ ] **Step 3: Confirm the build fails closed**

Run: `npm run snippet:build`

Expected: exit 0 and a size at or under 5120.

- [ ] **Step 4: Commit**

```bash
git add scripts/build-snippet.mjs
git commit -m "feat: raise the snippet gzip cap to 5 KB"
```

---

### Task 13: Read the People panel

**Files:**
- Create: `src/lib/human/queries.ts`
- Test: `src/lib/human/queries.dbtest.ts`

**Interfaces:**
- Produces: `lastDays(now: Date, days: number): { from: string; to: string }` with both dates inclusive. `previousWindow(range: { from: string; to: string }): { from: string; to: string }` of the same length, ending the day before `from`.
- Produces: `humanPanel(db: Db, siteId: string, range: { from: string; to: string }): Promise<HumanPanel>`.
- `HumanPanel` is `{ summary: { uniques: number; visits: number; pageviews: number; bounces: number; engagedSeconds: number }; previous: HumanPanel["summary"]; days: { day: string; humans: number; agents: number }[]; pages: { label: string; pageviews: number }[]; sources: { label: string; pageviews: number }[]; countries: { label: string; pageviews: number }[]; devices: { device: string; browser: string; os: string; pageviews: number }[]; seen: boolean }`.
- `seen` is true when any `human_pageviews` row exists for the site. Lists are the top 10 after summing the range. A null source label is `"Direct"`. An `is_other` row is labelled `"Other"` and is last, not part of the top 10. Agent counts are `agent_events` rows with `type = 'pageview'` per UTC day. Days in the range with no row are present with zeros.

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/human/queries.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { freshTestDb, seedSite } from "@/test/db";
import { rebuildHumanDay } from "./rebuild";
import { insertHumanPageview } from "./store";
import { humanPanel, lastDays, previousWindow } from "./queries";

test("the previous window is the equal period before the range", () => {
  assert.deepEqual(lastDays(new Date("2026-12-03T15:00:00Z"), 7), { from: "2026-11-27", to: "2026-12-03" });
  assert.deepEqual(previousWindow({ from: "2026-11-27", to: "2026-12-03" }), { from: "2026-11-20", to: "2026-11-26" });
});

let db: Db;
let pool: Pool;

before(async () => {
  ({ db, pool } = await freshTestDb());
});
after(() => pool.end());

test("the panel sums the rollup and reports the first raw visit", async () => {
  const seeded = await seedSite(db, "panel.example");
  await insertHumanPageview(db, {
    teamId: seeded.team.id,
    siteId: seeded.site.id,
    ts: new Date("2026-12-03T10:00:00Z"),
    viewId: "d".repeat(32),
    visitorHash: "h".repeat(32),
    path: "/pricing",
    referrerHost: null,
    utmSource: null,
    utmMedium: null,
    utmCampaign: null,
    country: "DE",
    device: "desktop",
    browser: "chrome",
    os: "windows",
  });
  await rebuildHumanDay(db, pool, "2026-12-03");
  const panel = await humanPanel(db, seeded.site.id, { from: "2026-12-03", to: "2026-12-03" });
  assert.equal(panel.seen, true);
  assert.equal(panel.summary.pageviews, 1);
  assert.equal(panel.summary.uniques, 1);
  assert.equal(panel.previous.pageviews, 0);
  assert.equal(panel.sources[0].label, "Direct");
  assert.equal(panel.days[0].humans, 1);
  assert.equal(panel.days[0].agents, 0);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/human/queries.dbtest.ts`

Expected: FAIL with "cannot find module".

- [ ] **Step 3: Write the minimal implementation**

Date math uses `Date.UTC` and `toISOString().slice(0, 10)`. The range length is the inclusive day count. `previousWindow` subtracts that many days from `from`.

`humanPanel` selects `human_daily` rows for the site in each window and sums them in JavaScript. One query per breakdown table, grouped by its label, ordered by pageviews descending. Agent counts are one grouped query on `agent_events`. Build the day list by walking from `from` to `to`. `seen` is `exists (select 1 from human_pageviews where site_id = $1)`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/human/queries.dbtest.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/human/queries.ts src/lib/human/queries.dbtest.ts
git commit -m "feat: read human rollups for the people panel"
```

---

### Task 14: Show the panel and wait for the first visit

**Files:**
- Modify: `src/app/sites/[id]/page.tsx`
- Create: `src/app/sites/[id]/PeoplePanel.tsx`
- Create: `src/app/sites/[id]/InstallWait.tsx`
- Create: `src/app/api/sites/[id]/human-seen/route.ts`
- Test: `src/lib/human/seen.dbtest.ts`

Read `node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md` before writing the route.

**Interfaces:**
- Consumes: `humanPanel`, `lastDays`, `snippetTag`.
- Produces: `hasHumanPageviewSince(db: Db, siteId: string, since: Date): Promise<boolean>`. The route `GET /api/sites/[id]/human-seen?since=` returns `{ seen: boolean }` for the logged-in team's site, `401` with no session, and `404` for a bad id or another team's site. It uses `getCurrentUser`, not `requireUser`, so a fetch is not redirected.

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/human/seen.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { freshTestDb, seedSite } from "@/test/db";
import { insertHumanPageview } from "./store";
import { hasHumanPageviewSince } from "./seen";

let db: Db;
let pool: Pool;

before(async () => {
  ({ db, pool } = await freshTestDb());
});
after(() => pool.end());

test("the install check sees a page view after the screen opened", async () => {
  const seeded = await seedSite(db, "wait.example");
  const opened = new Date("2026-12-03T10:00:00Z");
  assert.equal(await hasHumanPageviewSince(db, seeded.site.id, opened), false);
  await insertHumanPageview(db, {
    teamId: seeded.team.id,
    siteId: seeded.site.id,
    ts: new Date("2026-12-03T10:00:05Z"),
    viewId: "e".repeat(32),
    visitorHash: "h".repeat(32),
    path: "/",
    referrerHost: null,
    utmSource: null,
    utmMedium: null,
    utmCampaign: null,
    country: null,
    device: "desktop",
    browser: "chrome",
    os: "macos",
  });
  assert.equal(await hasHumanPageviewSince(db, seeded.site.id, opened), true);
  assert.equal(await hasHumanPageviewSince(db, seeded.site.id, new Date("2026-12-03T10:00:06Z")), false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/human/seen.dbtest.ts`

Expected: FAIL with "cannot find module".

- [ ] **Step 3: Write the minimal implementation**

`src/lib/human/seen.ts` queries `human_pageviews` for `site_id` and `ts >= since` with `limit 1`.

The route checks the id against the same UUID pattern as the site page, loads the site with `getSite(db(), user.teamId, id)`, and returns 404 when it is missing. `since` must parse as a date. An unparseable `since` returns `{ seen: false }`.

`PeoplePanel.tsx` is a server component. It receives `HumanPanel`. It shows the five numbers. Under the unique-visitor number it says `Counted once per day`. Under the visit number it says `Visits split at midnight`. Bounce rate is `bounces / visits`, or `0` when `visits` is 0, formatted as a percent. Average duration is `engagedSeconds / visits` in whole seconds, or `0`. The change versus `previous` is omitted when the previous value is 0. Then the day list, then the four lists. Empty lists say `No people in this range.` only when `summary.pageviews` is 0 and `seen` is true.

`InstallWait.tsx` is a client component. It shows the script tag, a button that copies it with `navigator.clipboard.writeText`, and the text `Waiting for your first visit`. It fetches the route every 3 seconds. On `{ seen: true }` it calls `router.refresh()`. After 5 minutes it stops and shows `Load the site with the snippet installed.` plus a `Check again` button that fetches once.

The site page loads `humanPanel` for `lastDays(new Date(), 7)`. When `seen` is false, render `InstallWait` and skip the numbers. When `seen` is true, render `PeoplePanel` under the existing install block. The agent event table stays.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx tsx --env-file=.env.test --test --test-concurrency=1 src/lib/human/seen.dbtest.ts && npx tsc --noEmit`

Expected: PASS and a clean typecheck.

- [ ] **Step 5: Commit**

```bash
git add src/lib/human/seen.ts src/lib/human/seen.dbtest.ts src/app/sites src/app/api/sites
git commit -m "feat: show the people panel and wait for the first visit"
```

---

### Task 15: A headless browser leaves no human row

**Files:**
- Modify: `e2e/agent.spec.ts`

**Interfaces:**
- Consumes: the snippet and the handler from the earlier tasks.

- [ ] **Step 1: Extend the existing end-to-end test**

After the poll that finds the agent page view, assert:

```ts
await expect
  .poll(async () => (await pool.query("SELECT count(*)::int AS n FROM human_pageviews WHERE site_id = $1", [siteId])).rows[0].n, { timeout: 15_000 })
  .toBe(0);
```

A headless session may insert a human row and then delete it when the score crosses the threshold. The poll waits until that delete has landed. The count must end at 0, not merely have been 0 at the start.

- [ ] **Step 2: Run the end-to-end test**

Run: `npm run test:e2e`

Expected: the existing agent test passes, and the new poll passes.

- [ ] **Step 3: Run the full checks**

Run: `npm test && npm run test:db && npx tsc --noEmit && npm run snippet:build`

Expected: unit tests pass, database tests pass, typecheck is clean, and the snippet is at or under 5120 bytes gzipped.

- [ ] **Step 4: Commit**

```bash
git add e2e/agent.spec.ts
git commit -m "test: a headless browser does not stay in human analytics"
```
