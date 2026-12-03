# Platinum Radar, Plan 1 of 4: Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A self-hostable Platinum Radar install where an owner logs in, adds a site, pastes one script tag, and sees AI agent events from that site stored with agent, category, verification label, network, robots compliance, and `llms.txt` flags.

**Architecture:** One Next.js 16 app in a new repo `platinum-radar`. A single intake route `POST /api/collect` validates batches (zod), enriches them with pure functions in `src/lib/agent-detect/` and `src/lib/ingest/`, and writes to a month-partitioned Postgres table. A browser snippet built with esbuild is served from `GET /a.js`. Docker Compose runs app, Postgres, and Caddy.

**Tech Stack:** Next.js 16.5 (App Router, `proxy.ts`), React 19, TypeScript, Tailwind 4, Drizzle ORM 0.45 + drizzle-kit 0.31 on `pg`, Postgres 17, zod 4, ipaddr.js 2, @node-rs/argon2, esbuild, node:test via tsx, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-02-platinum-radar-design.md`

**This plan covers spec sections:** 1 (repo, stack, env), 2.1 (snippet), 3 (intake and enrichment), 4 (storage, all tables except `daily_agent_stats`), 5 (owner login only, plus a site page listing raw events), 7 (compose and Caddy only).

**Later plans:** Plan 2 adds the Cloudflare Worker, WordPress plugin, platform detection, reverse-DNS and Web Bot Auth verification. Plan 3 adds the five dashboard pages and share links. Plan 4 adds `daily_agent_stats`, retention, the scheduler with daily and weekly refresh jobs, the weekly email, and Hetzner backups.

**Interim behaviour until Plan 4:** salts rotate lazily on the first event of each UTC day; vendor IP ranges load at startup when the table is empty; the ASN dataset downloads at startup when the cached file is older than 8 days; `robots.txt` and `llms.txt` are read once when a site is added.

**Deviation from the spec's testing section:** the "human-like page sends exactly one `ai_referral`" end-to-end test is a unit test of the snippet session (Task 12), because a Playwright browser cannot present itself as human without code paths that would also ship to production.

## Global Constraints

- License `AGPL-3.0-only`, `LICENSE` file is the GNU AGPL v3 text.
- Node 22 in Docker (`node:22-alpine`), Postgres `postgres:17-alpine`, Caddy `caddy:2-alpine`.
- Environment variables and defaults, verbatim: `DATABASE_URL` required, `APP_URL` required, `AUTH_SECRET` required, `SMTP_URL` unset, `RESEND_API_KEY` unset, `RETENTION_DAYS` `90`, `DETECTION_THRESHOLD` `70`, `AI_REFERRALS` `on`. Plan 1 adds `DATA_DIR` default `./data` (ASN cache location).
- Snippet: under 4 KB gzipped, no cookies, no `localStorage`, no `sessionStorage`, never throws into the host page, never logs to the console.
- Never stored: typed form values, `Cookie`, `Authorization`, `Proxy-Authorization`, `Set-Cookie` headers, anything from a visitor scored as human (except the anonymous `ai_referral` count).
- IP rule: full IP only when the network is a hosting provider or the IP is inside a vendor's published range; otherwise `/24` (IPv4) or `/48` (IPv6) in CIDR notation, truncated before the write.
- Intake: at most 50 events and 64 KB per request, otherwise `400`; unknown key `401`; snippet origin mismatch `403`; over 100 requests per second per site `429`; valid `202`.
- Every tenant-owned table carries `team_id`.
- Every new source file starts with a path comment, e.g. `// src/lib/env.ts`.
- Copy in the UI is English.

## Review Focus

1. Proxies send IPv4-mapped IPv6 (`::ffff:20.171.206.5`) or bracketed IPv6. These must verify and truncate as the IPv4 or IPv6 they are. Pinned in Task 4.
2. `X-Forwarded-For` with several hops, spaces, or garbage. The first valid entry wins; garbage falls back to `X-Real-IP`, then to no IP. Pinned in Task 11.
3. Client clocks that are wrong, or timestamps sent in seconds instead of milliseconds. Anything outside one hour back to five minutes ahead is replaced by server time. Pinned in Task 9.
4. A snippet on `www.` or a subdomain must be accepted for its site; a lookalike such as `evil-example.com` or `example.com.evil.io` must be rejected. Pinned in Tasks 10 and 11.
5. A site that pastes the snippet twice must record one session, not two. Pinned in Task 13 (end-to-end page includes the tag twice and expects one `pageview`).

---

### Task 1: Create the repo, dev database, and env parsing

**Files:**
- Create: `/Users/anttipasila/platinum-radar/` (via create-next-app)
- Create: `LICENSE`, `.env.example`, `.env.test`, `docker/compose.dev.yml`, `docker/init-test-db.sql`
- Create: `src/lib/env.ts`, `src/lib/env.test.ts`
- Modify: `package.json`, `.gitignore`
- Copy: spec and this plan into `docs/superpowers/`

**Interfaces:**
- Produces: `parseEnv(source: Record<string, string | undefined>): Env`, `env(): Env`, `type Env = { DATABASE_URL: string; APP_URL: string; AUTH_SECRET: string; SMTP_URL?: string; RESEND_API_KEY?: string; RETENTION_DAYS: number; DETECTION_THRESHOLD: number; AI_REFERRALS: "on" | "off"; DATA_DIR: string }`

- [ ] **Step 1: Scaffold**

```bash
cd /Users/anttipasila
npx create-next-app@16.5.0 platinum-radar --ts --tailwind --eslint --app --src-dir --import-alias "@/*" --use-npm --yes
cd platinum-radar
npm i drizzle-orm@0.45 pg zod@4 ipaddr.js@2 @node-rs/argon2
npm i -D drizzle-kit@0.31 @types/pg tsx esbuild @playwright/test
curl -sL https://www.gnu.org/licenses/agpl-3.0.txt -o LICENSE
npm pkg set license=AGPL-3.0-only
npm pkg set scripts.typecheck="tsc --noEmit"
npm pkg set scripts.test="tsx --test \"src/**/*.test.ts\""
mkdir -p docs/superpowers/specs docs/superpowers/plans
cp ../platinum2026/docs/superpowers/specs/2026-12-02-platinum-radar-design.md docs/superpowers/specs/
cp ../platinum2026/docs/superpowers/plans/2026-12-02-radar-foundation.md docs/superpowers/plans/
```

Read `node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md` and `16-proxy.md` before writing route or proxy code in later tasks.

- [ ] **Step 2: Dev database**

`docker/compose.dev.yml`:

```yaml
# docker/compose.dev.yml
services:
  db:
    image: postgres:17-alpine
    environment:
      POSTGRES_USER: radar
      POSTGRES_PASSWORD: radar
      POSTGRES_DB: radar
    ports:
      - "5433:5432"
    volumes:
      - radar-dev-db:/var/lib/postgresql/data
      - ./init-test-db.sql:/docker-entrypoint-initdb.d/init-test-db.sql:ro
volumes:
  radar-dev-db:
```

`docker/init-test-db.sql`:

```sql
-- docker/init-test-db.sql
CREATE DATABASE radar_test;
CREATE DATABASE radar_e2e;
```

`.env.example`:

```bash
# .env.example
DATABASE_URL=postgres://radar:radar@localhost:5433/radar
APP_URL=http://localhost:3000
# At least 32 characters. Generate with: openssl rand -base64 48
AUTH_SECRET=
SMTP_URL=
RESEND_API_KEY=
RETENTION_DAYS=90
DETECTION_THRESHOLD=70
AI_REFERRALS=on
DATA_DIR=./data
```

`.env.test` (committed; local Docker credentials only):

```bash
# .env.test
TEST_DATABASE_URL=postgres://radar:radar@localhost:5433/radar_test
E2E_DATABASE_URL=postgres://radar:radar@localhost:5433/radar_e2e
```

Append to `.gitignore`:

```text
!.env.example
!.env.test
/data
/data-e2e
/src/generated
/e2e/.state.json
/test-results
/playwright-report
```

Run:

```bash
cp .env.example .env.local
sed -i '' "s|^AUTH_SECRET=.*|AUTH_SECRET=$(openssl rand -base64 48)|" .env.local
docker compose -f docker/compose.dev.yml up -d
```

Expected: `docker compose -f docker/compose.dev.yml ps` shows `db` running.

- [ ] **Step 3: Write the failing env test**

`src/lib/env.test.ts`:

```ts
// src/lib/env.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseEnv } from "./env";

const base = {
  DATABASE_URL: "postgres://radar:radar@localhost:5433/radar",
  APP_URL: "http://localhost:3000",
  AUTH_SECRET: "x".repeat(32),
};

test("applies the spec defaults", () => {
  const e = parseEnv(base);
  assert.equal(e.RETENTION_DAYS, 90);
  assert.equal(e.DETECTION_THRESHOLD, 70);
  assert.equal(e.AI_REFERRALS, "on");
  assert.equal(e.DATA_DIR, "./data");
  assert.equal(e.SMTP_URL, undefined);
  assert.equal(e.RESEND_API_KEY, undefined);
});

test("treats empty optional strings as unset", () => {
  const e = parseEnv({ ...base, SMTP_URL: "", RESEND_API_KEY: "" });
  assert.equal(e.SMTP_URL, undefined);
  assert.equal(e.RESEND_API_KEY, undefined);
});

test("coerces numeric settings", () => {
  assert.equal(parseEnv({ ...base, DETECTION_THRESHOLD: "55" }).DETECTION_THRESHOLD, 55);
});

test("rejects a short AUTH_SECRET", () => {
  assert.throws(() => parseEnv({ ...base, AUTH_SECRET: "short" }));
});

test("rejects an unknown AI_REFERRALS value", () => {
  assert.throws(() => parseEnv({ ...base, AI_REFERRALS: "yes" }));
});

test("rejects a missing APP_URL", () => {
  assert.throws(() => parseEnv({ ...base, APP_URL: undefined }));
});
```

- [ ] **Step 4: Run it to see it fail**

Run: `npm test`
Expected: FAIL, `Cannot find module './env'`.

- [ ] **Step 5: Implement**

`src/lib/env.ts`:

```ts
// src/lib/env.ts
import { z } from "zod";

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v ? v : undefined));

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  APP_URL: z.url(),
  AUTH_SECRET: z.string().min(32),
  SMTP_URL: optionalString,
  RESEND_API_KEY: optionalString,
  RETENTION_DAYS: z.coerce.number().int().positive().default(90),
  DETECTION_THRESHOLD: z.coerce.number().int().min(1).max(100).default(70),
  AI_REFERRALS: z.enum(["on", "off"]).default("on"),
  DATA_DIR: z.string().min(1).default("./data"),
});

export type Env = z.infer<typeof schema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  return schema.parse(source);
}

let cached: Env | undefined;

export function env(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}
```

- [ ] **Step 6: Run it to see it pass**

Run: `npm test`
Expected: 6 tests pass.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "chore: scaffold Platinum Radar with env parsing and dev database"
```

---

### Task 2: Database schema, partitioned events table, migrations

**Files:**
- Create: `drizzle.config.ts`, `src/db/schema.ts`, `src/db/events.ts`, `src/db/index.ts`, `src/db/migrate.ts`, `src/db/partitions.ts`, `scripts/migrate.ts`
- Create: `drizzle/0000_*.sql` (generated), `drizzle/0001_agent_events.sql` (hand-written)
- Create: `src/test/db.ts`
- Test: `src/db/partitions.test.ts`, `src/db/partitions.dbtest.ts`
- Modify: `package.json` scripts

**Interfaces:**
- Produces: tables `teams`, `users`, `sites`, `shareLinks`, `aiReferrals`, `agentIpRanges`, `salts` (from `@/db/schema`); `agentEvents`, `CATEGORIES`, `type Category`, `VERIFICATIONS`, `type Verification`, `SOURCES`, `type EventSource` (from `@/db/events`); `type Db`, `createDb(url): { db: Db; pool: Pool }`, `db(): Db`, `pool(): Pool` (from `@/db`); `runMigrations(pool: Pool): Promise<void>`; `monthPartitions(now: Date, ahead?: number): { name: string; from: string; to: string }[]`, `ensurePartitions(db: Db, now: Date): Promise<void>`, `createPartitionGuard(db: Db): (now: Date) => Promise<void>`; test helper `freshTestDb(): Promise<{ db: Db; pool: Pool }>`.

- [ ] **Step 1: Write the failing unit test for partition names**

`src/db/partitions.test.ts`:

```ts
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
```

Run: `npm test` — Expected: FAIL, `Cannot find module './partitions'`.

- [ ] **Step 2: Write the schema**

`src/db/schema.ts`:

```ts
// src/db/schema.ts
import { sql } from "drizzle-orm";
import {
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const teams = pgTable("teams", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  createdAt: createdAt(),
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  teamId: uuid("team_id")
    .notNull()
    .references(() => teams.id, { onDelete: "cascade" }),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  createdAt: createdAt(),
});

export const sites = pgTable(
  "sites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    domain: text("domain").notNull(),
    publicKey: text("public_key").notNull().unique(),
    secretKeyHash: text("secret_key_hash").notNull().unique(),
    platform: text("platform"),
    robotsTxt: text("robots_txt"),
    robotsFetchedAt: timestamp("robots_fetched_at", { withTimezone: true }),
    llmsPaths: text("llms_paths").array().notNull().default(sql`'{}'::text[]`),
    reportRecipients: text("report_recipients").array().notNull().default(sql`'{}'::text[]`),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("sites_team_domain").on(t.teamId, t.domain)],
);

export const shareLinks = pgTable("share_links", {
  id: uuid("id").primaryKey().defaultRandom(),
  teamId: uuid("team_id")
    .notNull()
    .references(() => teams.id, { onDelete: "cascade" }),
  siteId: uuid("site_id")
    .notNull()
    .references(() => sites.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: createdAt(),
});

export const aiReferrals = pgTable(
  "ai_referrals",
  {
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    source: text("source").notNull(),
    landingPath: text("landing_path").notNull(),
    count: integer("count").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.siteId, t.day, t.source, t.landingPath] })],
);

export const agentIpRanges = pgTable(
  "agent_ip_ranges",
  {
    id: serial("id").primaryKey(),
    agent: text("agent").notNull(),
    cidr: text("cidr").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("agent_ip_ranges_agent").on(t.agent)],
);

export const salts = pgTable("salts", {
  day: date("day", { mode: "string" }).primaryKey(),
  salt: text("salt").notNull(),
  createdAt: createdAt(),
});
```

`src/db/events.ts`:

```ts
// src/db/events.ts
// The table itself is created by drizzle/0001_agent_events.sql (partitioned by month).
// drizzle.config.ts only reads schema.ts, so drizzle-kit never tries to manage it.
import { boolean, integer, jsonb, pgTable, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const CATEGORIES = [
  "training_crawler",
  "search_crawler",
  "user_fetcher",
  "browser_agent",
  "unidentified_automation",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const VERIFICATIONS = ["verified", "likely", "unverified", "spoofed"] as const;
export type Verification = (typeof VERIFICATIONS)[number];

export const SOURCES = ["snippet", "worker", "wordpress"] as const;
export type EventSource = (typeof SOURCES)[number];

export const agentEvents = pgTable("agent_events", {
  id: uuid("id").notNull().defaultRandom(),
  teamId: uuid("team_id").notNull(),
  siteId: uuid("site_id").notNull(),
  ts: timestamp("ts", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  source: text("source").$type<EventSource>().notNull(),
  visitId: text("visit_id").notNull(),
  agent: text("agent").notNull(),
  category: text("category").$type<Category>().notNull(),
  verification: text("verification").$type<Verification>().notNull(),
  score: smallint("score"),
  type: text("type").notNull(),
  path: text("path").notNull(),
  ip: text("ip"),
  asn: integer("asn"),
  asOrg: text("as_org"),
  country: text("country"),
  robotsAllowed: boolean("robots_allowed"),
  isLlms: boolean("is_llms").notNull().default(false),
  raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
});
```

`src/db/index.ts`:

```ts
// src/db/index.ts
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "@/lib/env";
import * as tables from "./schema";
import { agentEvents } from "./events";

const fullSchema = { ...tables, agentEvents };
export type Db = NodePgDatabase<typeof fullSchema>;

export function createDb(url: string): { db: Db; pool: Pool } {
  const pool = new Pool({ connectionString: url, max: 10 });
  return { db: drizzle(pool, { schema: fullSchema }), pool };
}

let shared: { db: Db; pool: Pool } | undefined;
const getShared = () => (shared ??= createDb(env().DATABASE_URL));

export const db = (): Db => getShared().db;
export const pool = (): Pool => getShared().pool;
```

`drizzle.config.ts`:

```ts
// drizzle.config.ts
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url: process.env.DATABASE_URL ?? "postgres://radar:radar@localhost:5433/radar" },
});
```

- [ ] **Step 3: Generate migrations**

```bash
npx drizzle-kit generate --name=init
npx drizzle-kit generate --custom --name=agent_events
```

Expected: `drizzle/0000_init.sql` with six tables, and an empty `drizzle/0001_agent_events.sql`. Replace the empty file's contents with:

```sql
-- drizzle/0001_agent_events.sql
CREATE TABLE agent_events (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  ts timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL CHECK (source IN ('snippet', 'worker', 'wordpress')),
  visit_id text NOT NULL,
  agent text NOT NULL,
  category text NOT NULL CHECK (category IN ('training_crawler', 'search_crawler', 'user_fetcher', 'browser_agent', 'unidentified_automation')),
  verification text NOT NULL CHECK (verification IN ('verified', 'likely', 'unverified', 'spoofed')),
  score smallint,
  type text NOT NULL,
  path text NOT NULL,
  ip text,
  asn integer,
  as_org text,
  country text,
  robots_allowed boolean,
  is_llms boolean NOT NULL DEFAULT false,
  raw jsonb NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (id, ts)
) PARTITION BY RANGE (ts);
--> statement-breakpoint
CREATE TABLE agent_events_default PARTITION OF agent_events DEFAULT;
--> statement-breakpoint
CREATE INDEX agent_events_site_ts ON agent_events (site_id, ts);
--> statement-breakpoint
CREATE INDEX agent_events_site_agent_ts ON agent_events (site_id, agent, ts);
--> statement-breakpoint
CREATE INDEX agent_events_site_visit_ts ON agent_events (site_id, visit_id, ts);
```

- [ ] **Step 4: Migration runner, partitions, test helper**

`src/db/migrate.ts`:

```ts
// src/db/migrate.ts
import path from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { Pool } from "pg";

// Two app instances starting together must not run migrations at the same time.
const MIGRATION_LOCK = 7_274_001;

export async function runMigrations(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK]);
    await migrate(drizzle(client), { migrationsFolder: path.join(process.cwd(), "drizzle") });
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK]).catch(() => {});
    client.release();
  }
}
```

`src/db/partitions.ts`:

```ts
// src/db/partitions.ts
import { sql } from "drizzle-orm";
import type { Db } from "./index";

export type MonthPartition = { name: string; from: string; to: string };

// Partitions are created ahead of time: once rows for a month land in
// agent_events_default, Postgres refuses to create that month's partition.
export function monthPartitions(now: Date, ahead = 2): MonthPartition[] {
  const out: MonthPartition[] = [];
  for (let i = 0; i <= ahead; i++) {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i, 1));
    const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i + 1, 1));
    const month = String(start.getUTCMonth() + 1).padStart(2, "0");
    out.push({
      name: `agent_events_y${start.getUTCFullYear()}m${month}`,
      from: start.toISOString(),
      to: end.toISOString(),
    });
  }
  return out;
}

export async function ensurePartitions(db: Db, now: Date): Promise<void> {
  for (const p of monthPartitions(now)) {
    // Names and bounds are built from Date values above, never from input.
    await db.execute(
      sql.raw(
        `CREATE TABLE IF NOT EXISTS ${p.name} PARTITION OF agent_events FOR VALUES FROM ('${p.from}') TO ('${p.to}')`,
      ),
    );
  }
}

export function createPartitionGuard(db: Db): (now: Date) => Promise<void> {
  let doneFor = "";
  let running: Promise<void> | null = null;
  return (now) => {
    const key = monthPartitions(now, 0)[0].name;
    if (key === doneFor) return Promise.resolve();
    running ??= ensurePartitions(db, now)
      .then(() => {
        doneFor = key;
      })
      .finally(() => {
        running = null;
      });
    return running;
  };
}
```

`scripts/migrate.ts`:

```ts
// scripts/migrate.ts
import { createDb } from "../src/db";
import { runMigrations } from "../src/db/migrate";
import { ensurePartitions } from "../src/db/partitions";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL is not set");
    process.exit(1);
  }
  const { db, pool } = createDb(url);
  await runMigrations(pool);
  await ensurePartitions(db, new Date());
  await pool.end();
  console.log("migrations applied");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
```

`src/test/db.ts`:

```ts
// src/test/db.ts
import type { Pool } from "pg";
import { createDb, type Db } from "@/db";
import { runMigrations } from "@/db/migrate";
import { ensurePartitions } from "@/db/partitions";

export async function freshTestDb(): Promise<{ db: Db; pool: Pool }> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL is not set (see .env.test)");
  const { db, pool } = createDb(url);
  await pool.query("DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await runMigrations(pool);
  await ensurePartitions(db, new Date());
  return { db, pool };
}
```

```bash
npm pkg set scripts.test:db="tsx --env-file=.env.test --test --test-concurrency=1 \"src/**/*.dbtest.ts\""
npm pkg set scripts.db:generate="drizzle-kit generate"
npm pkg set scripts.db:migrate="tsx --env-file=.env.local scripts/migrate.ts"
```

- [ ] **Step 5: Write the database test**

`src/db/partitions.dbtest.ts`:

```ts
// src/db/partitions.dbtest.ts
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { agentEvents } from "@/db/events";
import { monthPartitions } from "@/db/partitions";
import { sites, teams } from "@/db/schema";
import { freshTestDb } from "@/test/db";

let db: Db;
let pool: Pool;
before(async () => ({ db, pool } = await freshTestDb()));
after(() => pool.end());

async function seed() {
  const id = randomUUID().replace(/-/g, "");
  const [team] = await db.insert(teams).values({ name: "t" }).returning();
  const [site] = await db
    .insert(sites)
    .values({ teamId: team.id, domain: `s${id}.com`, publicKey: `pk_${id}`, secretKeyHash: `h${id}` })
    .returning();
  return { team, site };
}

test("an event lands in this month's partition", async () => {
  const { team, site } = await seed();
  const now = new Date();
  await db.insert(agentEvents).values({
    teamId: team.id,
    siteId: site.id,
    ts: now,
    source: "worker",
    visitId: "v1",
    agent: "GPTBot",
    category: "training_crawler",
    verification: "verified",
    type: "request",
    path: "/",
  });
  const { rows } = await pool.query("SELECT tableoid::regclass::text AS part FROM agent_events WHERE site_id = $1", [site.id]);
  assert.equal(rows[0].part, monthPartitions(now)[0].name);
});

test("an unknown category is rejected by the database", async () => {
  const { team, site } = await seed();
  await assert.rejects(
    pool.query(
      "INSERT INTO agent_events (team_id, site_id, ts, source, visit_id, agent, category, verification, type, path) VALUES ($1, $2, now(), 'worker', 'v', 'x', 'nope', 'verified', 'request', '/')",
      [team.id, site.id],
    ),
  );
});
```

- [ ] **Step 6: Run all tests**

Run: `npm test && npm run test:db && npm run db:migrate`
Expected: unit tests pass (8), db tests pass (2), `migrations applied`.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat(db): schema, month-partitioned agent_events, migrations"
```

---

### Task 3: Agent registry and user-agent classification

**Files:**
- Create: `src/lib/agent-detect/registry.ts`, `src/lib/agent-detect/classify.ts`
- Test: `src/lib/agent-detect/classify.test.ts`

**Interfaces:**
- Consumes: `type Category` from `@/db/events`.
- Produces: `type AgentDef = { name: string; vendor: string; pattern: RegExp; robotsToken: string; category: "training_crawler" | "search_crawler" | "user_fetcher"; ipListUrls: string[]; extraCidrs: string[] }`, `AGENTS: AgentDef[]`, `identifyAgent(ua: string | null | undefined): AgentDef | null`, `productToken(ua: string | null | undefined): string`, `isScriptClient(ua: string | null | undefined): boolean`.

- [ ] **Step 1: Write the failing test**

`src/lib/agent-detect/classify.test.ts`:

```ts
// src/lib/agent-detect/classify.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { identifyAgent, isScriptClient, productToken } from "./classify";
import { AGENTS } from "./registry";

const CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

test("GPTBot is a training crawler", () => {
  const a = identifyAgent("Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)");
  assert.equal(a?.name, "GPTBot");
  assert.equal(a?.category, "training_crawler");
});

test("ChatGPT-User is a user fetcher, OAI-SearchBot a search crawler", () => {
  assert.equal(identifyAgent("Mozilla/5.0 (compatible; ChatGPT-User/1.0; +https://openai.com/bot)")?.category, "user_fetcher");
  assert.equal(identifyAgent("Mozilla/5.0 (compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot)")?.category, "search_crawler");
});

test("Anthropic's three bots are told apart", () => {
  assert.equal(identifyAgent("Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)")?.name, "ClaudeBot");
  assert.equal(identifyAgent("Mozilla/5.0 (compatible; Claude-User/1.0)")?.name, "Claude-User");
  assert.equal(identifyAgent("Mozilla/5.0 (compatible; Claude-SearchBot/1.0)")?.name, "Claude-SearchBot");
});

test("Perplexity's bots are told apart", () => {
  assert.equal(identifyAgent("Mozilla/5.0 (compatible; PerplexityBot/1.0)")?.name, "PerplexityBot");
  assert.equal(identifyAgent("Mozilla/5.0 (compatible; Perplexity-User/1.0)")?.name, "Perplexity-User");
});

test("a normal browser and script clients are not registry agents", () => {
  assert.equal(identifyAgent(CHROME), null);
  assert.equal(identifyAgent("python-requests/2.31.0"), null);
  assert.equal(identifyAgent(""), null);
  assert.equal(identifyAgent(undefined), null);
});

test("script clients are recognised", () => {
  for (const ua of ["python-requests/2.31.0", "curl/8.4.0", "Go-http-client/2.0", "axios/1.6.0", "Scrapy/2.11 (+https://scrapy.org)", "node", ""]) {
    assert.equal(isScriptClient(ua), true, ua);
  }
  assert.equal(isScriptClient(CHROME), false);
});

test("productToken names unidentified clients", () => {
  assert.equal(productToken("python-requests/2.31.0"), "python-requests");
  assert.equal(productToken(""), "(empty user agent)");
  assert.equal(productToken(undefined), "(empty user agent)");
});

test("registry names are unique and every agent has a robots token", () => {
  const names = AGENTS.map((a) => a.name);
  assert.equal(new Set(names).size, names.length);
  for (const a of AGENTS) assert.ok(a.robotsToken.length > 0, a.name);
});
```

Run: `npm test` — Expected: FAIL, `Cannot find module './classify'`.

- [ ] **Step 2: Implement the registry**

`src/lib/agent-detect/registry.ts`:

```ts
// src/lib/agent-detect/registry.ts
// IP list URLs were checked on 2026-12-02. All of them use the
// { creationTime, prefixes: [{ ipv4Prefix } | { ipv6Prefix }] } shape.
// Anthropic publishes one list for its three bots; Claude-User also
// fetches from Anthropic's outbound ranges listed in extraCidrs.

export type AgentDef = {
  name: string;
  vendor: string;
  pattern: RegExp;
  robotsToken: string;
  category: "training_crawler" | "search_crawler" | "user_fetcher";
  ipListUrls: string[];
  extraCidrs: string[];
};

const CLAUDE_LIST = "https://claude.com/crawling/bots.json";
const GOOGLE_LIST = "https://developers.google.com/static/crawling/ipranges/common-crawlers.json";

export const AGENTS: AgentDef[] = [
  { name: "GPTBot", vendor: "OpenAI", pattern: /\bGPTBot\b/i, robotsToken: "GPTBot", category: "training_crawler", ipListUrls: ["https://openai.com/gptbot.json"], extraCidrs: [] },
  { name: "OAI-SearchBot", vendor: "OpenAI", pattern: /\bOAI-SearchBot\b/i, robotsToken: "OAI-SearchBot", category: "search_crawler", ipListUrls: ["https://openai.com/searchbot.json"], extraCidrs: [] },
  { name: "ChatGPT-User", vendor: "OpenAI", pattern: /\bChatGPT-User\b/i, robotsToken: "ChatGPT-User", category: "user_fetcher", ipListUrls: ["https://openai.com/chatgpt-user.json"], extraCidrs: [] },
  { name: "ClaudeBot", vendor: "Anthropic", pattern: /\bClaudeBot\b/i, robotsToken: "ClaudeBot", category: "training_crawler", ipListUrls: [CLAUDE_LIST], extraCidrs: [] },
  { name: "Claude-SearchBot", vendor: "Anthropic", pattern: /\bClaude-SearchBot\b/i, robotsToken: "Claude-SearchBot", category: "search_crawler", ipListUrls: [CLAUDE_LIST], extraCidrs: [] },
  { name: "Claude-User", vendor: "Anthropic", pattern: /\bClaude-User\b/i, robotsToken: "Claude-User", category: "user_fetcher", ipListUrls: [CLAUDE_LIST], extraCidrs: ["160.79.104.0/21", "153.61.208.0/20"] },
  { name: "PerplexityBot", vendor: "Perplexity", pattern: /\bPerplexityBot\b/i, robotsToken: "PerplexityBot", category: "search_crawler", ipListUrls: ["https://www.perplexity.ai/perplexitybot.json"], extraCidrs: [] },
  { name: "Perplexity-User", vendor: "Perplexity", pattern: /\bPerplexity-User\b/i, robotsToken: "Perplexity-User", category: "user_fetcher", ipListUrls: ["https://www.perplexity.ai/perplexity-user.json"], extraCidrs: [] },
  { name: "Googlebot", vendor: "Google", pattern: /\bGooglebot\b/i, robotsToken: "Googlebot", category: "search_crawler", ipListUrls: [GOOGLE_LIST], extraCidrs: [] },
  { name: "bingbot", vendor: "Microsoft", pattern: /\bbingbot\b/i, robotsToken: "bingbot", category: "search_crawler", ipListUrls: ["https://www.bing.com/toolbox/bingbot.json"], extraCidrs: [] },
  { name: "Applebot", vendor: "Apple", pattern: /\bApplebot\b/i, robotsToken: "Applebot", category: "search_crawler", ipListUrls: ["https://search.developer.apple.com/applebot.json"], extraCidrs: [] },
  { name: "DuckAssistBot", vendor: "DuckDuckGo", pattern: /\bDuckAssistBot\b/i, robotsToken: "DuckAssistBot", category: "search_crawler", ipListUrls: [], extraCidrs: [] },
  { name: "meta-externalagent", vendor: "Meta", pattern: /\bmeta-externalagent\b/i, robotsToken: "meta-externalagent", category: "training_crawler", ipListUrls: [], extraCidrs: [] },
  { name: "meta-externalfetcher", vendor: "Meta", pattern: /\bmeta-externalfetcher\b/i, robotsToken: "meta-externalfetcher", category: "user_fetcher", ipListUrls: [], extraCidrs: [] },
  { name: "Amazonbot", vendor: "Amazon", pattern: /\bAmazonbot\b/i, robotsToken: "Amazonbot", category: "training_crawler", ipListUrls: [], extraCidrs: [] },
  { name: "Bytespider", vendor: "ByteDance", pattern: /\bBytespider\b/i, robotsToken: "Bytespider", category: "training_crawler", ipListUrls: [], extraCidrs: [] },
  { name: "CCBot", vendor: "Common Crawl", pattern: /\bCCBot\b/, robotsToken: "CCBot", category: "training_crawler", ipListUrls: [], extraCidrs: [] },
  { name: "MistralAI-User", vendor: "Mistral", pattern: /\bMistralAI-User\b/i, robotsToken: "MistralAI-User", category: "user_fetcher", ipListUrls: [], extraCidrs: [] },
];
```

- [ ] **Step 3: Implement classification**

`src/lib/agent-detect/classify.ts`:

```ts
// src/lib/agent-detect/classify.ts
import { AGENTS, type AgentDef } from "./registry";

const SCRIPT_CLIENT =
  /^(python-requests|python-urllib|python-httpx|aiohttp|httpx|curl|wget|go-http-client|axios|node-fetch|undici|node$|got|okhttp|java\/|apache-httpclient|libwww-perl|scrapy|ruby|php)/i;

export function identifyAgent(userAgent: string | null | undefined): AgentDef | null {
  if (!userAgent) return null;
  return AGENTS.find((a) => a.pattern.test(userAgent)) ?? null;
}

export function productToken(userAgent: string | null | undefined): string {
  const ua = (userAgent ?? "").trim();
  if (!ua) return "(empty user agent)";
  return ua.split(/[\s/;(]/)[0].slice(0, 40) || "(unknown)";
}

export function isScriptClient(userAgent: string | null | undefined): boolean {
  const ua = (userAgent ?? "").trim();
  return ua === "" || SCRIPT_CLIENT.test(ua);
}
```

- [ ] **Step 4: Run tests**

Run: `npm test` — Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(agents): registry of AI agents and user-agent classification"
```

---

### Task 4: IP parsing, truncation, range index, verification

**Files:**
- Create: `src/lib/agent-detect/ip.ts`, `src/lib/agent-detect/ranges.ts`, `src/lib/agent-detect/verify.ts`
- Test: `src/lib/agent-detect/ip.test.ts`, `src/lib/agent-detect/verify.test.ts`

**Interfaces:**
- Consumes: `AgentDef` (Task 3), `Verification` (Task 2).
- Produces: `parseIp(input): ipaddr.IPv4 | ipaddr.IPv6 | null`, `normalizeIp(input: string | null | undefined): string | null`, `truncateIp(ip: string): string | null`; `type RangeIndex = { has(agent: string): boolean; contains(agent: string, ip: string): boolean; containsAny(ip: string): boolean }`, `buildRangeIndex(rows: { agent: string; cidr: string }[]): RangeIndex`; `verifyServerHit(def: AgentDef | null, ip: string | null, ranges: RangeIndex): Verification`.

- [ ] **Step 1: Write the failing tests**

`src/lib/agent-detect/ip.test.ts`:

```ts
// src/lib/agent-detect/ip.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeIp, truncateIp } from "./ip";

test("IPv4 is truncated to /24", () => {
  assert.equal(truncateIp("81.17.42.199"), "81.17.42.0/24");
});

test("IPv6 is truncated to /48", () => {
  assert.equal(truncateIp("2001:db8:1:2:3::1"), "2001:db8:1::/48");
});

test("IPv4-mapped IPv6 is treated as IPv4", () => {
  assert.equal(normalizeIp("::ffff:81.17.42.199"), "81.17.42.199");
  assert.equal(truncateIp("::ffff:81.17.42.199"), "81.17.42.0/24");
});

test("bracketed IPv6 and whitespace are accepted", () => {
  assert.equal(normalizeIp(" [2001:db8::1] "), "2001:db8::1");
});

test("garbage is rejected", () => {
  for (const bad of ["", "1", "999.1.1.1", "example.com", "1.2.3", null, undefined]) {
    assert.equal(normalizeIp(bad), null, String(bad));
  }
  assert.equal(truncateIp("nope"), null);
});
```

`src/lib/agent-detect/verify.test.ts`:

```ts
// src/lib/agent-detect/verify.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { identifyAgent } from "./classify";
import { buildRangeIndex } from "./ranges";
import { verifyServerHit } from "./verify";

const ranges = buildRangeIndex([
  { agent: "GPTBot", cidr: "20.171.206.0/24" },
  { agent: "GPTBot", cidr: "2a01:4ff:1::/48" },
  { agent: "GPTBot", cidr: "not-a-cidr" },
]);
const gptbot = identifyAgent("GPTBot/1.2");
const amazonbot = identifyAgent("Amazonbot/0.1");
const claudeUser = identifyAgent("Claude-User/1.0");

test("an IP inside the published range is verified", () => {
  assert.equal(verifyServerHit(gptbot, "20.171.206.5", ranges), "verified");
  assert.equal(verifyServerHit(gptbot, "2a01:4ff:1:5::9", ranges), "verified");
});

test("an IPv4-mapped IPv6 inside the range is verified", () => {
  assert.equal(verifyServerHit(gptbot, "::ffff:20.171.206.5", ranges), "verified");
});

test("an IP outside the published range is spoofed", () => {
  assert.equal(verifyServerHit(gptbot, "81.17.42.9", ranges), "spoofed");
});

test("agents without a published list are unverified", () => {
  assert.equal(verifyServerHit(amazonbot, "81.17.42.9", ranges), "unverified");
});

test("a listed agent whose list never loaded is unverified, not spoofed", () => {
  assert.equal(verifyServerHit(claudeUser, "81.17.42.9", ranges), "unverified");
});

test("no agent or no usable IP is unverified", () => {
  assert.equal(verifyServerHit(null, "20.171.206.5", ranges), "unverified");
  assert.equal(verifyServerHit(gptbot, null, ranges), "unverified");
  assert.equal(verifyServerHit(gptbot, "garbage", ranges), "unverified");
});

test("containsAny finds an IP in any agent's ranges", () => {
  assert.equal(ranges.containsAny("20.171.206.5"), true);
  assert.equal(ranges.containsAny("81.17.42.9"), false);
});
```

Run: `npm test` — Expected: FAIL, modules missing.

- [ ] **Step 2: Implement**

`src/lib/agent-detect/ip.ts`:

```ts
// src/lib/agent-detect/ip.ts
import ipaddr from "ipaddr.js";

export type ParsedIp = ipaddr.IPv4 | ipaddr.IPv6;

export function parseIp(input: string | null | undefined): ParsedIp | null {
  if (!input) return null;
  const s = input.trim().replace(/^\[|\]$/g, "");
  if (!ipaddr.IPv4.isValidFourPartDecimal(s) && !ipaddr.IPv6.isValid(s)) return null;
  return ipaddr.process(s);
}

export function normalizeIp(input: string | null | undefined): string | null {
  return parseIp(input)?.toString() ?? null;
}

export function truncateIp(ip: string): string | null {
  const p = parseIp(ip);
  if (!p) return null;
  if (p.kind() === "ipv4") {
    const [a, b, c] = (p as ipaddr.IPv4).octets;
    return `${a}.${b}.${c}.0/24`;
  }
  const [a, b, c] = (p as ipaddr.IPv6).parts;
  return `${new ipaddr.IPv6([a, b, c, 0, 0, 0, 0, 0]).toString()}/48`;
}
```

`src/lib/agent-detect/ranges.ts`:

```ts
// src/lib/agent-detect/ranges.ts
import ipaddr from "ipaddr.js";
import { parseIp, type ParsedIp } from "./ip";

type Cidr = [ParsedIp, number];

export type RangeIndex = {
  has(agent: string): boolean;
  contains(agent: string, ip: string): boolean;
  containsAny(ip: string): boolean;
};

function inCidr(ip: ParsedIp, [net, bits]: Cidr): boolean {
  if (ip.kind() !== net.kind()) return false;
  return ip.kind() === "ipv4"
    ? (ip as ipaddr.IPv4).match(net as ipaddr.IPv4, bits)
    : (ip as ipaddr.IPv6).match(net as ipaddr.IPv6, bits);
}

export function buildRangeIndex(rows: { agent: string; cidr: string }[]): RangeIndex {
  const byAgent = new Map<string, Cidr[]>();
  for (const r of rows) {
    let parsed: Cidr;
    try {
      parsed = ipaddr.parseCIDR(r.cidr);
    } catch {
      continue;
    }
    const list = byAgent.get(r.agent) ?? [];
    list.push(parsed);
    byAgent.set(r.agent, list);
  }
  const all = [...byAgent.values()].flat();
  return {
    has: (agent) => (byAgent.get(agent)?.length ?? 0) > 0,
    contains(agent, ip) {
      const p = parseIp(ip);
      return !!p && (byAgent.get(agent) ?? []).some((c) => inCidr(p, c));
    },
    containsAny(ip) {
      const p = parseIp(ip);
      return !!p && all.some((c) => inCidr(p, c));
    },
  };
}
```

`src/lib/agent-detect/verify.ts`:

```ts
// src/lib/agent-detect/verify.ts
import type { Verification } from "@/db/events";
import { parseIp } from "./ip";
import type { RangeIndex } from "./ranges";
import type { AgentDef } from "./registry";

// Snippet events are always "likely" and never pass through here.
export function verifyServerHit(def: AgentDef | null, ip: string | null, ranges: RangeIndex): Verification {
  if (!def || !ranges.has(def.name)) return "unverified";
  if (!ip || !parseIp(ip)) return "unverified";
  return ranges.contains(def.name, ip) ? "verified" : "spoofed";
}
```

- [ ] **Step 3: Run tests**

Run: `npm test` — Expected: all pass.

- [ ] **Step 4: Commit**

```bash
git add -A
git commit -m "feat(agents): IP truncation, range index, verified/spoofed labels"
```

---

### Task 5: Fetch and store vendor IP lists

**Files:**
- Create: `src/lib/http.ts`, `src/lib/agent-detect/ip-lists.ts`
- Test: `src/lib/agent-detect/ip-lists.test.ts`, `src/lib/agent-detect/ip-lists.dbtest.ts`

**Interfaces:**
- Consumes: `AGENTS` (Task 3), `buildRangeIndex`, `RangeIndex` (Task 4), `agentIpRanges`, `Db` (Task 2).
- Produces: `type FetchLike = (input: string, init?: RequestInit) => Promise<Response>`, `RADAR_USER_AGENT: string`; `parsePrefixList(json: unknown): string[]`, `fetchAgentRanges(fetchImpl?: FetchLike): Promise<{ rows: { agent: string; cidr: string }[]; failed: string[] }>`, `refreshIpRanges(db: Db, fetchImpl?: FetchLike): Promise<{ updated: string[]; failed: string[] }>`, `loadRangeIndex(db: Db): Promise<RangeIndex>`.

- [ ] **Step 1: Write the failing unit test**

`src/lib/agent-detect/ip-lists.test.ts`:

```ts
// src/lib/agent-detect/ip-lists.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchAgentRanges, parsePrefixList } from "./ip-lists";

const list = (...cidrs: string[]) => ({
  creationTime: "2026-12-01T00:00:00Z",
  prefixes: cidrs.map((c) => (c.includes(":") ? { ipv6Prefix: c } : { ipv4Prefix: c })),
});

test("parses IPv4 and IPv6 prefixes and drops junk", () => {
  const json = { prefixes: [{ ipv4Prefix: "20.171.206.0/24" }, { ipv6Prefix: "2001:db8::/32" }, { ipv4Prefix: "nope" }, {}, null] };
  assert.deepEqual(parsePrefixList(json), ["20.171.206.0/24", "2001:db8::/32"]);
});

test("rejects something that is not a prefix list", () => {
  assert.throws(() => parsePrefixList({ hello: 1 }));
  assert.throws(() => parsePrefixList(null));
});

test("fetches each URL once and reports agents whose list failed", async () => {
  const calls: string[] = [];
  const fake = async (url: string) => {
    calls.push(url);
    if (url === "https://openai.com/gptbot.json") return Response.json(list("20.171.206.0/24"));
    if (url === "https://claude.com/crawling/bots.json") return Response.json(list("216.73.216.0/22"));
    if (url === "https://www.bing.com/toolbox/bingbot.json") return Response.json(list());
    return new Response("not found", { status: 404 });
  };
  const { rows, failed } = await fetchAgentRanges(fake);

  assert.equal(calls.filter((u) => u === "https://claude.com/crawling/bots.json").length, 1);
  assert.deepEqual(rows.filter((r) => r.agent === "GPTBot"), [{ agent: "GPTBot", cidr: "20.171.206.0/24" }]);
  assert.deepEqual(
    rows.filter((r) => r.agent === "Claude-User").map((r) => r.cidr),
    ["216.73.216.0/22", "160.79.104.0/21", "153.61.208.0/20"],
  );
  assert.ok(failed.includes("OAI-SearchBot"));
  assert.ok(failed.includes("bingbot"), "an empty list counts as a failure");
  assert.ok(!failed.includes("Amazonbot"), "agents without lists are skipped, not failed");
});
```

Run: `npm test` — Expected: FAIL, module missing.

- [ ] **Step 2: Implement**

`src/lib/http.ts`:

```ts
// src/lib/http.ts
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export const RADAR_USER_AGENT = "PlatinumRadar/1.0";
```

`src/lib/agent-detect/ip-lists.ts`:

```ts
// src/lib/agent-detect/ip-lists.ts
import ipaddr from "ipaddr.js";
import { inArray } from "drizzle-orm";
import type { Db } from "@/db";
import { agentIpRanges } from "@/db/schema";
import { RADAR_USER_AGENT, type FetchLike } from "@/lib/http";
import { buildRangeIndex, type RangeIndex } from "./ranges";
import { AGENTS } from "./registry";

export function parsePrefixList(json: unknown): string[] {
  const prefixes = (json as { prefixes?: unknown } | null)?.prefixes;
  if (!Array.isArray(prefixes)) throw new Error("not a prefix list");
  const out: string[] = [];
  for (const p of prefixes) {
    if (!p || typeof p !== "object") continue;
    const v = (p as Record<string, unknown>).ipv4Prefix ?? (p as Record<string, unknown>).ipv6Prefix;
    if (typeof v === "string" && ipaddr.isValidCIDR(v)) out.push(v);
  }
  return out;
}

export async function fetchAgentRanges(
  fetchImpl: FetchLike = fetch,
): Promise<{ rows: { agent: string; cidr: string }[]; failed: string[] }> {
  const byUrl = new Map<string, Promise<string[] | null>>();
  const load = (url: string) => {
    if (!byUrl.has(url)) {
      byUrl.set(
        url,
        (async () => {
          try {
            const res = await fetchImpl(url, {
              signal: AbortSignal.timeout(10_000),
              headers: { "user-agent": RADAR_USER_AGENT },
            });
            if (!res.ok) return null;
            const cidrs = parsePrefixList(await res.json());
            return cidrs.length > 0 ? cidrs : null;
          } catch {
            return null;
          }
        })(),
      );
    }
    return byUrl.get(url)!;
  };

  const rows: { agent: string; cidr: string }[] = [];
  const failed: string[] = [];
  for (const def of AGENTS) {
    if (def.ipListUrls.length === 0) continue;
    const lists = await Promise.all(def.ipListUrls.map(load));
    if (lists.some((l) => l === null)) {
      failed.push(def.name);
      continue;
    }
    for (const cidr of [...(lists.flat() as string[]), ...def.extraCidrs]) rows.push({ agent: def.name, cidr });
  }
  return { rows, failed };
}

// A failed list keeps that agent's previous rows.
export async function refreshIpRanges(
  db: Db,
  fetchImpl?: FetchLike,
): Promise<{ updated: string[]; failed: string[] }> {
  const { rows, failed } = await fetchAgentRanges(fetchImpl);
  const updated = [...new Set(rows.map((r) => r.agent))];
  if (updated.length > 0) {
    const fetchedAt = new Date();
    await db.transaction(async (tx) => {
      await tx.delete(agentIpRanges).where(inArray(agentIpRanges.agent, updated));
      await tx.insert(agentIpRanges).values(rows.map((r) => ({ ...r, fetchedAt })));
    });
  }
  return { updated, failed };
}

export async function loadRangeIndex(db: Db): Promise<RangeIndex> {
  const rows = await db.select({ agent: agentIpRanges.agent, cidr: agentIpRanges.cidr }).from(agentIpRanges);
  return buildRangeIndex(rows);
}
```

- [ ] **Step 3: Write the database test**

`src/lib/agent-detect/ip-lists.dbtest.ts`:

```ts
// src/lib/agent-detect/ip-lists.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { freshTestDb } from "@/test/db";
import { loadRangeIndex, refreshIpRanges } from "./ip-lists";

let db: Db;
let pool: Pool;
before(async () => ({ db, pool } = await freshTestDb()));
after(() => pool.end());

const ok = (cidr: string) => async () => Response.json({ prefixes: [{ ipv4Prefix: cidr }] });

test("a failed refresh keeps the previous ranges for that agent", async () => {
  await refreshIpRanges(db, ok("20.171.206.0/24"));
  let index = await loadRangeIndex(db);
  assert.equal(index.contains("GPTBot", "20.171.206.5"), true);

  const gptbotDown = async (url: string) =>
    url === "https://openai.com/gptbot.json" ? new Response("", { status: 500 }) : Response.json({ prefixes: [{ ipv4Prefix: "1.1.1.0/24" }] });
  const result = await refreshIpRanges(db, gptbotDown);

  assert.ok(result.failed.includes("GPTBot"));
  index = await loadRangeIndex(db);
  assert.equal(index.contains("GPTBot", "20.171.206.5"), true, "old GPTBot range kept");
  assert.equal(index.contains("OAI-SearchBot", "1.1.1.9"), true, "other agents updated");
  assert.equal(index.contains("OAI-SearchBot", "20.171.206.5"), false, "old OAI-SearchBot range replaced");
});
```

- [ ] **Step 4: Run tests**

Run: `npm test && npm run test:db` — Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(agents): fetch and store vendor IP lists, keep old lists on failure"
```

---

### Task 6: ASN lookup and the data-centre vs home network rule

**Files:**
- Create: `src/lib/agent-detect/asn.ts`, `src/lib/agent-detect/hosting.ts`
- Test: `src/lib/agent-detect/asn.test.ts`, `src/lib/agent-detect/hosting.test.ts`

**Interfaces:**
- Consumes: `parseIp`, `normalizeIp`, `truncateIp` (Task 4), `FetchLike`, `RADAR_USER_AGENT` (Task 5).
- Produces: `type AsnInfo = { asn: number; org: string; country: string | null }`, `type AsnLookup = (ip: string) => AsnInfo | null`, `NO_ASN: AsnLookup`, `parseAsnTsv(text: string): AsnLookup`, `loadAsnLookup(dataDir: string, opts?: { fetchImpl?: FetchLike; now?: Date }): Promise<AsnLookup>`; `HOSTING_ASNS: Set<number>`, `isHostingNetwork(info: AsnInfo | null): boolean`, `storableIp(ip: string, keepFull: boolean): string | null`.

- [ ] **Step 1: Write the failing tests**

`src/lib/agent-detect/asn.test.ts`:

```ts
// src/lib/agent-detect/asn.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { loadAsnLookup, NO_ASN, parseAsnTsv } from "./asn";

const TSV = [
  "1.0.0.0\t1.0.0.255\t13335\tUS\tCLOUDFLARENET",
  "1.0.1.0\t1.0.3.255\t0\tNone\tNot routed",
  "20.0.0.0\t20.255.255.255\t8075\tUS\tMICROSOFT-CORP-MSN-AS-BLOCK",
  "81.17.0.0\t81.17.63.255\t3320\tDE\tDTAG Internet service provider operations",
  "2001:db8::\t2001:db8:ffff:ffff:ffff:ffff:ffff:ffff\t64500\tFI\tEXAMPLE-V6",
  "",
].join("\n");

test("looks up IPv4 ranges", () => {
  const lookup = parseAsnTsv(TSV);
  assert.deepEqual(lookup("20.171.206.5"), { asn: 8075, org: "MICROSOFT-CORP-MSN-AS-BLOCK", country: "US" });
  assert.deepEqual(lookup("81.17.42.9"), { asn: 3320, org: "DTAG Internet service provider operations", country: "DE" });
  assert.equal(lookup("1.0.0.0")?.asn, 13335);
  assert.equal(lookup("1.0.0.255")?.asn, 13335);
});

test("not-routed rows and gaps return null", () => {
  const lookup = parseAsnTsv(TSV);
  assert.equal(lookup("1.0.2.1"), null);
  assert.equal(lookup("9.9.9.9"), null);
});

test("looks up IPv6 and IPv4-mapped addresses", () => {
  const lookup = parseAsnTsv(TSV);
  assert.equal(lookup("2001:db8:1::1")?.asn, 64500);
  assert.equal(lookup("::ffff:20.1.1.1")?.asn, 8075);
  assert.equal(lookup("garbage"), null);
});

test("loads a fresh cached file without downloading", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "radar-asn-"));
  await writeFile(path.join(dir, "ip2asn-combined.tsv.gz"), gzipSync(TSV));
  const lookup = await loadAsnLookup(dir, {
    fetchImpl: async () => {
      throw new Error("must not download");
    },
  });
  assert.equal(lookup("20.1.1.1")?.asn, 8075);
});

test("returns NO_ASN when there is no file and the download fails", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "radar-asn-"));
  const lookup = await loadAsnLookup(dir, { fetchImpl: async () => new Response("", { status: 503 }) });
  assert.equal(lookup, NO_ASN);
});
```

`src/lib/agent-detect/hosting.test.ts`:

```ts
// src/lib/agent-detect/hosting.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { isHostingNetwork, storableIp } from "./hosting";

test("big cloud ASNs are hosting networks", () => {
  assert.equal(isHostingNetwork({ asn: 16509, org: "AMAZON-02", country: "US" }), true);
  assert.equal(isHostingNetwork({ asn: 24940, org: "HETZNER-AS", country: "DE" }), true);
});

test("an org name that says hosting counts", () => {
  assert.equal(isHostingNetwork({ asn: 99999, org: "Example Cloud Hosting Ltd", country: "GB" }), true);
});

test("home ISPs and unknown networks do not", () => {
  assert.equal(isHostingNetwork({ asn: 3320, org: "DTAG Internet service provider operations", country: "DE" }), false);
  assert.equal(isHostingNetwork(null), false);
});

test("storableIp keeps or truncates", () => {
  assert.equal(storableIp("81.17.42.9", true), "81.17.42.9");
  assert.equal(storableIp("81.17.42.9", false), "81.17.42.0/24");
  assert.equal(storableIp("2001:db8:1:2::1", false), "2001:db8:1::/48");
  assert.equal(storableIp("nope", true), null);
});
```

Run: `npm test` — Expected: FAIL, modules missing.

- [ ] **Step 2: Implement ASN lookup**

`src/lib/agent-detect/asn.ts`:

```ts
// src/lib/agent-detect/asn.ts
// Data: iptoasn.com ip2asn-combined (public domain). Columns:
// range_start, range_end, AS_number, country_code, AS_description. AS 0 = not routed.
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import ipaddr from "ipaddr.js";
import { RADAR_USER_AGENT, type FetchLike } from "@/lib/http";
import { parseIp } from "./ip";

export type AsnInfo = { asn: number; org: string; country: string | null };
export type AsnLookup = (ip: string) => AsnInfo | null;

export const NO_ASN: AsnLookup = () => null;

const ASN_URL = "https://iptoasn.com/data/ip2asn-combined.tsv.gz";
const ASN_FILE = "ip2asn-combined.tsv.gz";
const MAX_AGE_MS = 8 * 24 * 60 * 60 * 1000;

const v4ToNum = (s: string) => {
  const [a, b, c, d] = ipaddr.IPv4.parse(s).octets;
  return ((a << 24) >>> 0) + (b << 16) + (c << 8) + d;
};
const v6ToBig = (s: string) => ipaddr.IPv6.parse(s).parts.reduce((acc, part) => (acc << 16n) + BigInt(part), 0n);

function lastAtOrBelow<T extends number | bigint>(starts: T[], x: T): number {
  let lo = 0;
  let hi = starts.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid] <= x) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

export function parseAsnTsv(text: string): AsnLookup {
  const infos: AsnInfo[] = [];
  const infoIndex = new Map<string, number>();
  const v4: [number, number, number][] = [];
  const v6: [bigint, bigint, number][] = [];

  for (const line of text.split("\n")) {
    const [start, end, asnStr, country, org] = line.split("\t");
    const asn = Number(asnStr);
    if (!start || !end || !asn) continue;
    const key = `${asn}|${country}|${org}`;
    let idx = infoIndex.get(key);
    if (idx === undefined) {
      idx = infos.length;
      infos.push({ asn, org: (org ?? "").trim(), country: country && country !== "None" ? country : null });
      infoIndex.set(key, idx);
    }
    try {
      if (start.includes(":")) v6.push([v6ToBig(start), v6ToBig(end), idx]);
      else v4.push([v4ToNum(start), v4ToNum(end), idx]);
    } catch {
      continue;
    }
  }
  v4.sort((a, b) => a[0] - b[0]);
  v6.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const v4Starts = v4.map((r) => r[0]);
  const v6Starts = v6.map((r) => r[0]);

  return (ip) => {
    const p = parseIp(ip);
    if (!p) return null;
    if (p.kind() === "ipv4") {
      const x = v4ToNum(p.toString());
      const i = lastAtOrBelow(v4Starts, x);
      return i >= 0 && x <= v4[i][1] ? infos[v4[i][2]] : null;
    }
    const x = v6ToBig(p.toString());
    const i = lastAtOrBelow(v6Starts, x);
    return i >= 0 && x <= v6[i][1] ? infos[v6[i][2]] : null;
  };
}

export async function loadAsnLookup(
  dataDir: string,
  opts: { fetchImpl?: FetchLike; now?: Date } = {},
): Promise<AsnLookup> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = (opts.now ?? new Date()).getTime();
  const file = path.join(dataDir, ASN_FILE);
  const info = await stat(file).catch(() => null);

  if (!info || now - info.mtimeMs > MAX_AGE_MS) {
    try {
      const res = await fetchImpl(ASN_URL, {
        signal: AbortSignal.timeout(120_000),
        headers: { "user-agent": RADAR_USER_AGENT },
      });
      if (!res.ok) throw new Error(`ASN download returned ${res.status}`);
      await mkdir(dataDir, { recursive: true });
      await writeFile(`${file}.tmp`, Buffer.from(await res.arrayBuffer()));
      await rename(`${file}.tmp`, file);
    } catch (err) {
      console.warn("ASN dataset download failed; using the cached copy if there is one", err);
    }
  }

  try {
    return parseAsnTsv(gunzipSync(await readFile(file)).toString("utf8"));
  } catch {
    return NO_ASN;
  }
}
```

- [ ] **Step 3: Implement the hosting rule**

`src/lib/agent-detect/hosting.ts`:

```ts
// src/lib/agent-detect/hosting.ts
// Full IPs are stored only for data-centre networks. A home or mobile IP can
// belong to a person (for example Claude in Chrome running on their laptop),
// so it is cut to /24 or /48 before it is written.
import type { AsnInfo } from "./asn";
import { normalizeIp, truncateIp } from "./ip";

export const HOSTING_ASNS = new Set<number>([
  16509, 14618, // Amazon
  15169, 396982, 19527, // Google
  8075, 8068, // Microsoft
  13335, // Cloudflare
  24940, 213230, // Hetzner
  16276, // OVH
  14061, // DigitalOcean
  63949, // Akamai / Linode
  31898, // Oracle
  45102, // Alibaba
  132203, // Tencent
  20473, // Vultr
  51167, // Contabo
  12876, // Scaleway
  60781, // LeaseWeb
  9009, // M247
  36352, // ColoCrossing
]);

const HOSTING_ORG = /\b(hosting|datacenter|data center|data-center|cloud|servers?|colo|colocation|vps)\b/i;

export function isHostingNetwork(info: AsnInfo | null): boolean {
  if (!info) return false;
  return HOSTING_ASNS.has(info.asn) || HOSTING_ORG.test(info.org);
}

export function storableIp(ip: string, keepFull: boolean): string | null {
  return keepFull ? normalizeIp(ip) : truncateIp(ip);
}
```

- [ ] **Step 4: Run tests**

Run: `npm test` — Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(agents): ASN lookup from iptoasn and the hosting-network IP rule"
```

---

### Task 7: robots.txt rules and llms.txt paths

**Files:**
- Create: `src/lib/agent-detect/robots.ts`, `src/lib/agent-detect/llms.ts`
- Test: `src/lib/agent-detect/robots.test.ts`, `src/lib/agent-detect/llms.test.ts`

**Interfaces:**
- Produces: `type RobotsGroup = { agents: string[]; rules: { allow: boolean; pattern: string }[] }`, `parseRobots(text: string): RobotsGroup[]`, `isAllowed(groups: RobotsGroup[] | null, token: string, path: string): boolean | null`; `extractLlmsPaths(domain: string, llmsTxt: string): string[]`, `isLlmsPath(pathWithQuery: string, llmsPaths: string[]): boolean`.

- [ ] **Step 1: Write the failing tests**

`src/lib/agent-detect/robots.test.ts`:

```ts
// src/lib/agent-detect/robots.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { isAllowed, parseRobots } from "./robots";

const ROBOTS = "\uFEFF# comment\r\nUser-agent: GPTBot\r\nDisallow: /private\r\n\r\nUSER-AGENT: *\r\nDisallow: /admin\r\nAllow: /admin/public\r\nDisallow: /*.pdf$\r\nSitemap: https://example.com/sitemap.xml\r\n";

test("an agent's own group applies, other agents fall back to *", () => {
  const rules = parseRobots(ROBOTS);
  assert.equal(isAllowed(rules, "GPTBot", "/private/x"), false);
  assert.equal(isAllowed(rules, "GPTBot", "/admin"), true, "GPTBot has its own group, so * does not apply");
  assert.equal(isAllowed(rules, "ClaudeBot", "/private/x"), true);
  assert.equal(isAllowed(rules, "ClaudeBot", "/admin/settings"), false);
});

test("the longest match wins and Allow wins a tie", () => {
  const rules = parseRobots(ROBOTS);
  assert.equal(isAllowed(rules, "ClaudeBot", "/admin/public/page"), true);
  const tie = parseRobots("User-agent: *\nDisallow: /a\nAllow: /a");
  assert.equal(isAllowed(tie, "x", "/a"), true);
});

test("wildcards and $ anchors", () => {
  const rules = parseRobots(ROBOTS);
  assert.equal(isAllowed(rules, "ClaudeBot", "/files/menu.pdf"), false);
  assert.equal(isAllowed(rules, "ClaudeBot", "/files/menu.pdf?x=1"), true);
});

test("token matching ignores case; empty Disallow allows everything", () => {
  const rules = parseRobots("User-agent: gptbot\nDisallow:\n");
  assert.equal(isAllowed(rules, "GPTBot", "/anything"), true);
});

test("consecutive user-agent lines share one group", () => {
  const rules = parseRobots("User-agent: GPTBot\nUser-agent: ClaudeBot\nDisallow: /\n");
  assert.equal(isAllowed(rules, "GPTBot", "/x"), false);
  assert.equal(isAllowed(rules, "ClaudeBot", "/x"), false);
  assert.equal(isAllowed(rules, "PerplexityBot", "/x"), true);
});

test("no robots.txt known means null; an empty one allows all", () => {
  assert.equal(isAllowed(null, "GPTBot", "/x"), null);
  assert.equal(isAllowed(parseRobots(""), "GPTBot", "/x"), true);
});
```

`src/lib/agent-detect/llms.test.ts`:

```ts
// src/lib/agent-detect/llms.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { extractLlmsPaths, isLlmsPath } from "./llms";

const LLMS = `# Example
- [Pricing](https://example.com/llms-pricing.txt)
- [Docs](/docs/overview.md)
- [Shop](https://shop.example.com/products.md)
- [Other](https://other.com/x.md)
- [Page](https://example.com/about)
<https://www.example.com/faq.txt>`;

test("collects same-site .md and .txt links", () => {
  assert.deepEqual(extractLlmsPaths("example.com", LLMS), ["/docs/overview.md", "/faq.txt", "/llms-pricing.txt", "/products.md"]);
});

test("recognises llms paths, ignoring the query", () => {
  const paths = ["/llms-pricing.txt"];
  assert.equal(isLlmsPath("/llms.txt", paths), true);
  assert.equal(isLlmsPath("/llms-full.txt?x=1", paths), true);
  assert.equal(isLlmsPath("/llms-pricing.txt", paths), true);
  assert.equal(isLlmsPath("/pricing", paths), false);
});
```

Run: `npm test` — Expected: FAIL, modules missing.

- [ ] **Step 2: Implement**

`src/lib/agent-detect/robots.ts`:

```ts
// src/lib/agent-detect/robots.ts
// RFC 9309: an agent uses the groups naming its token; with none, the * groups.
// Among matching rules the longest pattern wins, and Allow wins a tie.
export type RobotsRule = { allow: boolean; pattern: string };
export type RobotsGroup = { agents: string[]; rules: RobotsRule[] };

export function parseRobots(text: string): RobotsGroup[] {
  const groups: RobotsGroup[] = [];
  let current: RobotsGroup | null = null;
  let lastWasAgent = false;
  for (const rawLine of text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    const sep = line.indexOf(":");
    if (!line || sep === -1) continue;
    const key = line.slice(0, sep).trim().toLowerCase();
    const value = line.slice(sep + 1).trim();
    if (key === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if ((key === "allow" || key === "disallow") && current && value !== "") {
      current.rules.push({ allow: key === "allow", pattern: value });
    }
  }
  return groups;
}

const escapeRe = (s: string) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&");

function matches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith("$");
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const re = new RegExp(`^${body.split("*").map(escapeRe).join(".*")}${anchored ? "$" : ""}`);
  return re.test(path);
}

export function isAllowed(groups: RobotsGroup[] | null, token: string, path: string): boolean | null {
  if (!groups) return null;
  const t = token.toLowerCase();
  const own = groups.filter((g) => g.agents.includes(t));
  const applicable = own.length > 0 ? own : groups.filter((g) => g.agents.includes("*"));
  let best: { len: number; allow: boolean } | null = null;
  for (const rule of applicable.flatMap((g) => g.rules)) {
    if (!matches(rule.pattern, path)) continue;
    const len = rule.pattern.length;
    if (!best || len > best.len || (len === best.len && rule.allow)) best = { len, allow: rule.allow };
  }
  return best ? best.allow : true;
}
```

`src/lib/agent-detect/llms.ts`:

```ts
// src/lib/agent-detect/llms.ts
const LINK = /\]\(([^)\s]+)\)|<(https?:\/\/[^>\s]+)>|(https?:\/\/[^\s)>\]]+)/g;

export function extractLlmsPaths(domain: string, llmsTxt: string): string[] {
  const paths = new Set<string>();
  for (const m of llmsTxt.matchAll(LINK)) {
    const raw = m[1] ?? m[2] ?? m[3];
    let url: URL;
    try {
      url = new URL(raw, `https://${domain}/`);
    } catch {
      continue;
    }
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    if (host !== domain && !host.endsWith(`.${domain}`)) continue;
    if (!/\.(md|txt)$/i.test(url.pathname)) continue;
    paths.add(url.pathname);
  }
  return [...paths].sort();
}

export function isLlmsPath(pathWithQuery: string, llmsPaths: string[]): boolean {
  const p = pathWithQuery.split(/[?#]/)[0];
  return p === "/llms.txt" || p === "/llms-full.txt" || llmsPaths.includes(p);
}
```

- [ ] **Step 3: Run tests**

Run: `npm test` — Expected: all pass.

- [ ] **Step 4: Commit**

```bash
git add -A
git commit -m "feat(agents): robots.txt evaluation and llms.txt path detection"
```

---

### Task 8: Visit IDs and the daily salt

**Files:**
- Create: `src/lib/ingest/visit.ts`
- Test: `src/lib/ingest/visit.test.ts`, `src/lib/ingest/visit.dbtest.ts`

**Interfaces:**
- Consumes: `salts`, `Db` (Task 2).
- Produces: `visitId(salt: string, siteId: string, ip: string, userAgent: string): string` (32 hex chars), `utcDay(now: Date): string`, `getDailySalt(db: Db, now: Date): Promise<string>`, `createSaltCache(load: (now: Date) => Promise<string>): (now: Date) => Promise<string>`.

- [ ] **Step 1: Write the failing tests**

`src/lib/ingest/visit.test.ts`:

```ts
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
```

`src/lib/ingest/visit.dbtest.ts`:

```ts
// src/lib/ingest/visit.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { freshTestDb } from "@/test/db";
import { getDailySalt } from "./visit";

let db: Db;
let pool: Pool;
before(async () => ({ db, pool } = await freshTestDb()));
after(() => pool.end());

test("one salt per day, and older salts are deleted", async () => {
  const day1 = new Date("2026-12-01T10:00:00Z");
  const day2 = new Date("2026-12-02T10:00:00Z");
  const s1 = await getDailySalt(db, day1);
  assert.equal(await getDailySalt(db, day1), s1);
  const s2 = await getDailySalt(db, day2);
  assert.notEqual(s2, s1);
  const { rows } = await pool.query("SELECT day::text FROM salts");
  assert.deepEqual(rows, [{ day: "2026-12-02" }]);
});
```

Run: `npm test` — Expected: FAIL, module missing.

- [ ] **Step 2: Implement**

`src/lib/ingest/visit.ts`:

```ts
// src/lib/ingest/visit.ts
// Visits are linked without storing the IP: the hash mixes in a salt that
// changes every UTC day and is deleted afterwards (Plausible's approach).
import { createHash, randomBytes } from "node:crypto";
import { eq, lt } from "drizzle-orm";
import type { Db } from "@/db";
import { salts } from "@/db/schema";

export function visitId(salt: string, siteId: string, ip: string, userAgent: string): string {
  return createHash("sha256").update(`${salt}|${siteId}|${ip}|${userAgent}`).digest("hex").slice(0, 32);
}

export function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export async function getDailySalt(db: Db, now: Date): Promise<string> {
  const day = utcDay(now);
  await db.insert(salts).values({ day, salt: randomBytes(32).toString("hex") }).onConflictDoNothing();
  await db.delete(salts).where(lt(salts.day, day));
  const [row] = await db.select().from(salts).where(eq(salts.day, day));
  return row.salt;
}

export function createSaltCache(load: (now: Date) => Promise<string>): (now: Date) => Promise<string> {
  let day = "";
  let value: Promise<string> | null = null;
  return (now) => {
    const d = utcDay(now);
    if (d !== day || !value) {
      day = d;
      value = load(now).catch((err) => {
        value = null;
        throw err;
      });
    }
    return value;
  };
}
```

- [ ] **Step 3: Run tests**

Run: `npm test && npm run test:db` — Expected: all pass.

- [ ] **Step 4: Commit**

```bash
git add -A
git commit -m "feat(ingest): salted daily visit IDs"
```

---

### Task 9: Intake schemas and enrichment

**Files:**
- Create: `src/lib/ingest/schema.ts`, `src/lib/ingest/enrich.ts`
- Test: `src/lib/ingest/schema.test.ts`, `src/lib/ingest/enrich.test.ts`

**Interfaces:**
- Consumes: `identifyAgent`, `productToken` (Task 3); `normalizeIp` (Task 4); `RangeIndex`, `verifyServerHit` (Task 4); `AsnLookup` (Task 6); `isHostingNetwork`, `storableIp` (Task 6); `RobotsGroup`, `isAllowed`, `isLlmsPath` (Task 7); `visitId` (Task 8); `agentEvents` (Task 2).
- Produces: `AI_SOURCES`, `type AiSource`, `EVENT_TYPES`, `MAX_BODY_BYTES = 65536`, `collectBodySchema`, `type CollectBody`, `type SnippetBatch`, `type AiReferral`, `type ServerBatch`; `type EventRow`, `type SiteContext = { id: string; teamId: string; domain: string; robots: RobotsGroup[] | null; llmsPaths: string[] }`, `type EnrichContext = { site: SiteContext; ranges: RangeIndex; asn: AsnLookup; salt: string; now: Date }`, `clampTs(t: number, now: Date): Date`, `enrichSnippetBatch(batch: SnippetBatch, req: { ip: string | null; userAgent: string }, ctx: EnrichContext): EventRow[]`, `enrichServerBatch(batch: ServerBatch, ctx: EnrichContext): EventRow[]`.

- [ ] **Step 1: Write the failing schema test**

`src/lib/ingest/schema.test.ts`:

```ts
// src/lib/ingest/schema.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { collectBodySchema } from "./schema";

const event = { type: "pageview", t: 1, path: "/", data: {} };
const snippet = { kind: "snippet", key: "pk_abcdefghijklmnopqrstuvwx", score: 90, agentHint: null, events: [event] };

test("accepts the three body kinds", () => {
  assert.equal(collectBodySchema.safeParse(snippet).success, true);
  assert.equal(collectBodySchema.safeParse({ kind: "ai_referral", key: snippet.key, source: "chatgpt", path: "/" }).success, true);
  const hit = { t: 1, method: "GET", path: "/", ip: "1.2.3.4", headers: { "user-agent": "GPTBot" }, status: 200, bytes: null, ttfbMs: null, cf: null };
  assert.equal(collectBodySchema.safeParse({ kind: "server", source: "worker", hits: [hit] }).success, true);
});

test("rejects 51 events, an unknown event type, and a bad key", () => {
  assert.equal(collectBodySchema.safeParse({ ...snippet, events: Array(51).fill(event) }).success, false);
  assert.equal(collectBodySchema.safeParse({ ...snippet, events: [{ ...event, type: "hover" }] }).success, false);
  assert.equal(collectBodySchema.safeParse({ ...snippet, key: "sk_abcdefghijklmnopqrstuvwx" }).success, false);
});

test("rejects an unknown AI source and an unknown kind", () => {
  assert.equal(collectBodySchema.safeParse({ kind: "ai_referral", key: snippet.key, source: "bard", path: "/" }).success, false);
  assert.equal(collectBodySchema.safeParse({ kind: "other" }).success, false);
});
```

Run: `npm test` — Expected: FAIL, module missing.

- [ ] **Step 2: Implement the schema**

`src/lib/ingest/schema.ts`:

```ts
// src/lib/ingest/schema.ts
import { z } from "zod";

export const MAX_BODY_BYTES = 64 * 1024;

export const AI_SOURCES = ["chatgpt", "perplexity", "claude", "gemini", "copilot"] as const;
export type AiSource = (typeof AI_SOURCES)[number];

export const EVENT_TYPES = [
  "pageview",
  "scroll",
  "click",
  "pointer",
  "keys",
  "form",
  "select",
  "copy",
  "visibility",
  "focus",
  "leave",
] as const;

const publicKey = z.string().regex(/^pk_[A-Za-z0-9_-]{16,64}$/);
const path = z.string().min(1).max(2048);
const t = z.number().finite();
const data = z.record(z.string(), z.unknown());

export const snippetBatchSchema = z.object({
  kind: z.literal("snippet"),
  key: publicKey,
  score: z.number().min(0).max(100),
  agentHint: z.string().max(40).nullable(),
  fingerprint: data.optional(),
  signals: data.optional(),
  events: z
    .array(z.object({ type: z.enum(EVENT_TYPES), t, path, data: data.default({}) }))
    .min(1)
    .max(50),
});

export const aiReferralSchema = z.object({
  kind: z.literal("ai_referral"),
  key: publicKey,
  source: z.enum(AI_SOURCES),
  path,
});

export const serverBatchSchema = z.object({
  kind: z.literal("server"),
  source: z.enum(["worker", "wordpress"]),
  hits: z
    .array(
      z.object({
        t,
        method: z.string().min(1).max(16),
        path,
        ip: z.string().max(64),
        headers: z.record(z.string(), z.string().max(4096)),
        status: z.number().int().min(100).max(599),
        bytes: z.number().int().min(0).nullable(),
        ttfbMs: z.number().min(0).nullable(),
        cf: data.nullable(),
      }),
    )
    .min(1)
    .max(50),
});

export const collectBodySchema = z.discriminatedUnion("kind", [snippetBatchSchema, aiReferralSchema, serverBatchSchema]);

export type CollectBody = z.infer<typeof collectBodySchema>;
export type SnippetBatch = z.infer<typeof snippetBatchSchema>;
export type AiReferral = z.infer<typeof aiReferralSchema>;
export type ServerBatch = z.infer<typeof serverBatchSchema>;
```

- [ ] **Step 3: Write the failing enrichment test**

`src/lib/ingest/enrich.test.ts`:

```ts
// src/lib/ingest/enrich.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AsnLookup } from "@/lib/agent-detect/asn";
import { buildRangeIndex } from "@/lib/agent-detect/ranges";
import { parseRobots } from "@/lib/agent-detect/robots";
import { clampTs, enrichServerBatch, enrichSnippetBatch, type EnrichContext } from "./enrich";
import type { ServerBatch, SnippetBatch } from "./schema";

const NOW = new Date("2026-12-02T15:00:00Z");
const asn: AsnLookup = (ip) =>
  ip.startsWith("20.")
    ? { asn: 8075, org: "MICROSOFT-CORP-MSN-AS-BLOCK", country: "US" }
    : ip.startsWith("81.")
      ? { asn: 3320, org: "DTAG Internet service provider operations", country: "DE" }
      : null;

const ctx: EnrichContext = {
  site: { id: "site-1", teamId: "team-1", domain: "example.com", robots: parseRobots("User-agent: GPTBot\nDisallow: /private"), llmsPaths: ["/llms-pricing.txt"] },
  ranges: buildRangeIndex([{ agent: "GPTBot", cidr: "20.171.206.0/24" }]),
  asn,
  salt: "salt",
  now: NOW,
};

const hit = (ua: string, ip: string, path = "/") => ({
  t: NOW.getTime(),
  method: "GET",
  path,
  ip,
  headers: { "User-Agent": ua, Cookie: "secret=1", Authorization: "Bearer x", Accept: "*/*" },
  status: 200,
  bytes: 1234,
  ttfbMs: 40,
  cf: { asn: 8075 },
});
const server = (...hits: ServerBatch["hits"]): ServerBatch => ({ kind: "server", source: "worker", hits });

test("a real GPTBot is verified, keeps its full IP, and is flagged on a disallowed path", () => {
  const [row] = enrichServerBatch(server(hit("GPTBot/1.2", "20.171.206.5", "/private/x")), ctx);
  assert.equal(row.agent, "GPTBot");
  assert.equal(row.category, "training_crawler");
  assert.equal(row.verification, "verified");
  assert.equal(row.ip, "20.171.206.5");
  assert.equal(row.asn, 8075);
  assert.equal(row.country, "US");
  assert.equal(row.robotsAllowed, false);
  assert.equal(row.type, "request");
  assert.equal(row.source, "worker");
});

test("cookies and auth headers are never stored", () => {
  const [row] = enrichServerBatch(server(hit("GPTBot/1.2", "20.171.206.5")), ctx);
  const headers = (row.raw as { headers: Record<string, string> }).headers;
  assert.equal(headers.cookie, undefined);
  assert.equal(headers.authorization, undefined);
  assert.equal(headers["user-agent"], "GPTBot/1.2");
  assert.equal(headers.accept, "*/*");
});

test("a fake GPTBot from a home network is spoofed and its IP truncated", () => {
  const [row] = enrichServerBatch(server(hit("GPTBot/1.2", "81.17.42.9")), ctx);
  assert.equal(row.verification, "spoofed");
  assert.equal(row.ip, "81.17.42.0/24");
});

test("a script client is unidentified automation with no robots verdict", () => {
  const [row] = enrichServerBatch(server(hit("python-requests/2.31.0", "81.17.42.9", "/private")), ctx);
  assert.equal(row.category, "unidentified_automation");
  assert.equal(row.agent, "python-requests");
  assert.equal(row.verification, "unverified");
  assert.equal(row.robotsAllowed, null);
});

test("llms.txt fetches are flagged", () => {
  const rows = enrichServerBatch(server(hit("ClaudeBot/1.0", "81.1.1.1", "/llms.txt"), hit("ClaudeBot/1.0", "81.1.1.1", "/llms-pricing.txt?v=2"), hit("ClaudeBot/1.0", "81.1.1.1", "/about")), ctx);
  assert.deepEqual(rows.map((r) => r.isLlms), [true, true, false]);
});

test("snippet events are likely browser agents with one visit and fingerprint once", () => {
  const batch: SnippetBatch = {
    kind: "snippet",
    key: "pk_abcdefghijklmnopqrstuvwx",
    score: 88.6,
    agentHint: "Playwright",
    fingerprint: { tz: "UTC" },
    signals: { webdriver: true },
    events: [
      { type: "pageview", t: NOW.getTime(), path: "/pricing", data: { title: "Pricing" } },
      { type: "click", t: NOW.getTime(), path: "/pricing", data: { tag: "a" } },
    ],
  };
  const rows = enrichSnippetBatch(batch, { ip: "81.17.42.9", userAgent: "Mozilla/5.0 HeadlessChrome/131" }, ctx);
  assert.equal(rows.length, 2);
  for (const r of rows) {
    assert.equal(r.category, "browser_agent");
    assert.equal(r.verification, "likely");
    assert.equal(r.agent, "Playwright");
    assert.equal(r.score, 89);
    assert.equal(r.ip, "81.17.42.0/24");
    assert.equal(r.source, "snippet");
  }
  assert.equal(rows[0].visitId, rows[1].visitId);
  assert.deepEqual((rows[0].raw as Record<string, unknown>).fingerprint, { tz: "UTC" });
  assert.equal((rows[1].raw as Record<string, unknown>).fingerprint, undefined);
});

test("a browser agent on a cloud network keeps its full IP", () => {
  const batch: SnippetBatch = { kind: "snippet", key: "pk_abcdefghijklmnopqrstuvwx", score: 90, agentHint: null, events: [{ type: "pageview", t: NOW.getTime(), path: "/", data: {} }] };
  const [row] = enrichSnippetBatch(batch, { ip: "20.1.2.3", userAgent: "Mozilla/5.0" }, ctx);
  assert.equal(row.ip, "20.1.2.3");
  assert.equal(row.agent, "Unknown browser agent");
});

test("clampTs replaces timestamps outside one hour back to five minutes ahead", () => {
  assert.equal(clampTs(NOW.getTime() - 30 * 60_000, NOW).getTime(), NOW.getTime() - 30 * 60_000);
  assert.equal(clampTs(NOW.getTime() - 2 * 3_600_000, NOW).getTime(), NOW.getTime());
  assert.equal(clampTs(NOW.getTime() + 10 * 60_000, NOW).getTime(), NOW.getTime());
  assert.equal(clampTs(Math.floor(NOW.getTime() / 1000), NOW).getTime(), NOW.getTime(), "seconds instead of ms");
});
```

- [ ] **Step 4: Implement enrichment**

`src/lib/ingest/enrich.ts`:

```ts
// src/lib/ingest/enrich.ts
import type { agentEvents } from "@/db/events";
import type { AsnLookup } from "@/lib/agent-detect/asn";
import { identifyAgent, productToken } from "@/lib/agent-detect/classify";
import { isHostingNetwork, storableIp } from "@/lib/agent-detect/hosting";
import { normalizeIp } from "@/lib/agent-detect/ip";
import { isLlmsPath } from "@/lib/agent-detect/llms";
import type { RangeIndex } from "@/lib/agent-detect/ranges";
import { isAllowed, type RobotsGroup } from "@/lib/agent-detect/robots";
import { verifyServerHit } from "@/lib/agent-detect/verify";
import type { ServerBatch, SnippetBatch } from "./schema";
import { visitId } from "./visit";

export type EventRow = typeof agentEvents.$inferInsert;

export type SiteContext = {
  id: string;
  teamId: string;
  domain: string;
  robots: RobotsGroup[] | null;
  llmsPaths: string[];
};

export type EnrichContext = { site: SiteContext; ranges: RangeIndex; asn: AsnLookup; salt: string; now: Date };

const STRIPPED_HEADERS = new Set(["cookie", "authorization", "proxy-authorization", "set-cookie"]);
const HOUR_MS = 3_600_000;
const FUTURE_MS = 300_000;

export function clampTs(t: number, now: Date): Date {
  const n = now.getTime();
  return t >= n - HOUR_MS && t <= n + FUTURE_MS ? new Date(t) : new Date(n);
}

function networkFields(ip: string | null, inVendorRange: boolean, asn: AsnLookup) {
  if (!ip) return { ip: null, asn: null, asOrg: null, country: null };
  const info = asn(ip);
  return {
    ip: storableIp(ip, inVendorRange || isHostingNetwork(info)),
    asn: info?.asn ?? null,
    asOrg: info?.org ?? null,
    country: info?.country ?? null,
  };
}

export function enrichSnippetBatch(
  batch: SnippetBatch,
  req: { ip: string | null; userAgent: string },
  ctx: EnrichContext,
): EventRow[] {
  const def = identifyAgent(req.userAgent);
  const ip = normalizeIp(req.ip);
  const net = networkFields(ip, false, ctx.asn);
  const vid = visitId(ctx.salt, ctx.site.id, ip ?? "", req.userAgent);
  const agent = def?.name ?? batch.agentHint ?? "Unknown browser agent";

  return batch.events.map((e, i) => ({
    teamId: ctx.site.teamId,
    siteId: ctx.site.id,
    ts: clampTs(e.t, ctx.now),
    source: "snippet",
    visitId: vid,
    agent,
    category: "browser_agent",
    verification: "likely",
    score: Math.round(batch.score),
    type: e.type,
    path: e.path,
    ...net,
    robotsAllowed: def ? isAllowed(ctx.site.robots, def.robotsToken, e.path) : null,
    isLlms: isLlmsPath(e.path, ctx.site.llmsPaths),
    raw: {
      data: e.data,
      userAgent: req.userAgent,
      ...(i === 0 && batch.fingerprint ? { fingerprint: batch.fingerprint } : {}),
      ...(i === 0 && batch.signals ? { signals: batch.signals } : {}),
    },
  }));
}

export function enrichServerBatch(batch: ServerBatch, ctx: EnrichContext): EventRow[] {
  return batch.hits.map((h) => {
    const headers = Object.fromEntries(
      Object.entries(h.headers)
        .map(([k, v]) => [k.toLowerCase(), v] as const)
        .filter(([k]) => !STRIPPED_HEADERS.has(k)),
    );
    const ua = headers["user-agent"] ?? "";
    const def = identifyAgent(ua);
    const ip = normalizeIp(h.ip);
    const verification = verifyServerHit(def, ip, ctx.ranges);
    const inVendorRange = verification === "verified" || (ip !== null && ctx.ranges.containsAny(ip));

    return {
      teamId: ctx.site.teamId,
      siteId: ctx.site.id,
      ts: clampTs(h.t, ctx.now),
      source: batch.source,
      visitId: visitId(ctx.salt, ctx.site.id, ip ?? "", ua),
      agent: def?.name ?? productToken(ua),
      category: def?.category ?? "unidentified_automation",
      verification,
      score: null,
      type: "request",
      path: h.path,
      ...networkFields(ip, inVendorRange, ctx.asn),
      robotsAllowed: def ? isAllowed(ctx.site.robots, def.robotsToken, h.path) : null,
      isLlms: isLlmsPath(h.path, ctx.site.llmsPaths),
      raw: { method: h.method, headers, status: h.status, bytes: h.bytes, ttfbMs: h.ttfbMs, cf: h.cf },
    };
  });
}
```

- [ ] **Step 5: Run tests**

Run: `npm test` — Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat(ingest): intake schemas and event enrichment"
```

---

### Task 10: Sites: domains, keys, storage, robots and llms fetch

**Files:**
- Create: `src/lib/sites/domain.ts`, `src/lib/sites/keys.ts`, `src/lib/sites/repo.ts`, `src/lib/sites/files.ts`
- Modify: `src/test/db.ts` (add `seedSite`)
- Test: `src/lib/sites/domain.test.ts`, `src/lib/sites/keys.test.ts`, `src/lib/sites/files.test.ts`, `src/lib/sites/repo.dbtest.ts`

**Interfaces:**
- Consumes: `parseIp` (Task 4), `extractLlmsPaths` (Task 7), `FetchLike`, `RADAR_USER_AGENT` (Task 5), `sites`, `Db` (Task 2).
- Produces: `normalizeDomain(input: string): string | null`, `hostMatchesDomain(host: string, domain: string): boolean`, `originMatchesDomain(origin: string | null, domain: string): boolean`; `generateKeys(): { publicKey: string; secretKey: string }`, `hashKey(key: string): string`; `type SiteRow`, `class SiteExistsError`, `createSite(db, input: { teamId: string; domain: string; robotsTxt: string | null; robotsFetchedAt: Date | null; llmsPaths: string[] }): Promise<{ site: SiteRow; publicKey: string; secretKey: string }>`, `findSiteByPublicKey(db, key): Promise<SiteRow | null>`, `findSiteBySecretKey(db, key): Promise<SiteRow | null>`, `getSite(db, teamId, siteId): Promise<SiteRow | null>`, `listSites(db, teamId): Promise<SiteRow[]>`; `fetchSiteFiles(domain: string, fetchImpl?: FetchLike, now?: Date): Promise<{ robotsTxt: string | null; robotsFetchedAt: Date | null; llmsPaths: string[] }>`; test helper `seedSite(db, domain?)`.

- [ ] **Step 1: Write the failing unit tests**

`src/lib/sites/domain.test.ts`:

```ts
// src/lib/sites/domain.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeDomain, originMatchesDomain } from "./domain";

test("normalizes what people type", () => {
  assert.equal(normalizeDomain("https://WWW.Example.com/path?x=1"), "example.com");
  assert.equal(normalizeDomain("example.com."), "example.com");
  assert.equal(normalizeDomain(" shop.example.co.uk "), "shop.example.co.uk");
  assert.equal(normalizeDomain("localhost"), "localhost");
});

test("rejects IPs and nonsense", () => {
  for (const bad of ["", "192.168.1.1", "[::1]", "not a domain", "http://", "example"]) {
    assert.equal(normalizeDomain(bad), null, bad);
  }
});

test("accepts the site, www, and subdomains as origins", () => {
  assert.equal(originMatchesDomain("https://example.com", "example.com"), true);
  assert.equal(originMatchesDomain("https://www.example.com", "example.com"), true);
  assert.equal(originMatchesDomain("https://shop.example.com:8443", "example.com"), true);
});

test("rejects lookalikes and missing origins", () => {
  assert.equal(originMatchesDomain("https://evil-example.com", "example.com"), false);
  assert.equal(originMatchesDomain("https://example.com.evil.io", "example.com"), false);
  assert.equal(originMatchesDomain("null", "example.com"), false);
  assert.equal(originMatchesDomain(null, "example.com"), false);
});
```

`src/lib/sites/keys.test.ts`:

```ts
// src/lib/sites/keys.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeys, hashKey } from "./keys";

test("keys have the expected shape and are random", () => {
  const a = generateKeys();
  const b = generateKeys();
  assert.match(a.publicKey, /^pk_[A-Za-z0-9_-]{24}$/);
  assert.match(a.secretKey, /^sk_[A-Za-z0-9_-]{43}$/);
  assert.notEqual(a.publicKey, b.publicKey);
});

test("hashKey is a stable sha256 hex", () => {
  assert.match(hashKey("sk_x"), /^[0-9a-f]{64}$/);
  assert.equal(hashKey("sk_x"), hashKey("sk_x"));
});
```

`src/lib/sites/files.test.ts`:

```ts
// src/lib/sites/files.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchSiteFiles } from "./files";

const NOW = new Date("2026-12-02T15:00:00Z");

test("stores robots.txt and same-site llms links", async () => {
  const fake = async (url: string) => {
    if (url === "https://example.com/robots.txt") return new Response("User-agent: *\nDisallow: /admin");
    if (url === "https://example.com/llms.txt") return new Response("- [Pricing](/llms-pricing.txt)");
    return new Response("", { status: 404 });
  };
  assert.deepEqual(await fetchSiteFiles("example.com", fake, NOW), {
    robotsTxt: "User-agent: *\nDisallow: /admin",
    robotsFetchedAt: NOW,
    llmsPaths: ["/llms-pricing.txt"],
  });
});

test("a 404 robots.txt means allow all; a network failure means unknown", async () => {
  const notFound = await fetchSiteFiles("example.com", async () => new Response("", { status: 404 }), NOW);
  assert.equal(notFound.robotsTxt, "");
  assert.equal(notFound.robotsFetchedAt, NOW);

  const down = await fetchSiteFiles("example.com", async () => {
    throw new Error("ECONNREFUSED");
  }, NOW);
  assert.deepEqual(down, { robotsTxt: null, robotsFetchedAt: null, llmsPaths: [] });
});
```

Run: `npm test` — Expected: FAIL, modules missing.

- [ ] **Step 2: Implement**

`src/lib/sites/domain.ts`:

```ts
// src/lib/sites/domain.ts
import { parseIp } from "@/lib/agent-detect/ip";

const HOSTNAME = /^([a-z0-9-]+\.)+[a-z0-9-]{2,}$/;

export function normalizeDomain(input: string): string | null {
  const trimmed = input.trim().toLowerCase();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, "").replace(/\.$/, "");
  if (!host || parseIp(host)) return null;
  if (host !== "localhost" && !HOSTNAME.test(host)) return null;
  return host;
}

export function hostMatchesDomain(host: string, domain: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  return h === domain || h.endsWith(`.${domain}`);
}

export function originMatchesDomain(origin: string | null, domain: string): boolean {
  if (!origin) return false;
  try {
    return hostMatchesDomain(new URL(origin).hostname, domain);
  } catch {
    return false;
  }
}
```

`src/lib/sites/keys.ts`:

```ts
// src/lib/sites/keys.ts
import { createHash, randomBytes } from "node:crypto";

export function generateKeys(): { publicKey: string; secretKey: string } {
  return {
    publicKey: `pk_${randomBytes(18).toString("base64url")}`,
    secretKey: `sk_${randomBytes(32).toString("base64url")}`,
  };
}

export function hashKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}
```

`src/lib/sites/files.ts`:

```ts
// src/lib/sites/files.ts
import { extractLlmsPaths } from "@/lib/agent-detect/llms";
import { RADAR_USER_AGENT, type FetchLike } from "@/lib/http";

export type SiteFiles = { robotsTxt: string | null; robotsFetchedAt: Date | null; llmsPaths: string[] };

type Fetched = { ok: boolean; status: number; text: string } | null;

// robots.txt: 200 = rules, 4xx = no rules (allow all, stored as ""),
// 5xx or network failure = unknown (null), so robots_allowed stays null.
export async function fetchSiteFiles(domain: string, fetchImpl: FetchLike = fetch, now = new Date()): Promise<SiteFiles> {
  const get = async (path: string): Promise<Fetched> => {
    try {
      const res = await fetchImpl(`https://${domain}${path}`, {
        signal: AbortSignal.timeout(6_000),
        redirect: "follow",
        headers: { "user-agent": RADAR_USER_AGENT },
      });
      return { ok: res.ok, status: res.status, text: res.ok ? (await res.text()).slice(0, 500_000) : "" };
    } catch {
      return null;
    }
  };
  const [robots, llms] = await Promise.all([get("/robots.txt"), get("/llms.txt")]);
  const robotsMissing = robots !== null && robots.status >= 400 && robots.status < 500;

  return {
    robotsTxt: robots?.ok ? robots.text : robotsMissing ? "" : null,
    robotsFetchedAt: robots?.ok || robotsMissing ? now : null,
    llmsPaths: llms?.ok ? extractLlmsPaths(domain, llms.text) : [],
  };
}
```

`src/lib/sites/repo.ts`:

```ts
// src/lib/sites/repo.ts
import { and, asc, eq } from "drizzle-orm";
import type { Db } from "@/db";
import { sites } from "@/db/schema";
import { generateKeys, hashKey } from "./keys";

export type SiteRow = typeof sites.$inferSelect;

export class SiteExistsError extends Error {
  constructor(domain: string) {
    super(`Site ${domain} already exists`);
  }
}

export type NewSite = {
  teamId: string;
  domain: string;
  robotsTxt: string | null;
  robotsFetchedAt: Date | null;
  llmsPaths: string[];
};

function isUniqueViolation(err: unknown, constraint: string): boolean {
  const e = ((err as { cause?: unknown })?.cause ?? err) as { code?: string; constraint?: string } | null;
  return e?.code === "23505" && e?.constraint === constraint;
}

export async function createSite(db: Db, input: NewSite): Promise<{ site: SiteRow; publicKey: string; secretKey: string }> {
  const { publicKey, secretKey } = generateKeys();
  try {
    const [site] = await db
      .insert(sites)
      .values({ ...input, publicKey, secretKeyHash: hashKey(secretKey) })
      .returning();
    return { site, publicKey, secretKey };
  } catch (err) {
    if (isUniqueViolation(err, "sites_team_domain")) throw new SiteExistsError(input.domain);
    throw err;
  }
}

export async function findSiteByPublicKey(db: Db, key: string): Promise<SiteRow | null> {
  const [row] = await db.select().from(sites).where(eq(sites.publicKey, key)).limit(1);
  return row ?? null;
}

export async function findSiteBySecretKey(db: Db, key: string): Promise<SiteRow | null> {
  const [row] = await db.select().from(sites).where(eq(sites.secretKeyHash, hashKey(key))).limit(1);
  return row ?? null;
}

export async function getSite(db: Db, teamId: string, siteId: string): Promise<SiteRow | null> {
  const [row] = await db
    .select()
    .from(sites)
    .where(and(eq(sites.teamId, teamId), eq(sites.id, siteId)))
    .limit(1);
  return row ?? null;
}

export async function listSites(db: Db, teamId: string): Promise<SiteRow[]> {
  return db.select().from(sites).where(eq(sites.teamId, teamId)).orderBy(asc(sites.domain));
}
```

Append to `src/test/db.ts`:

```ts
import { teams } from "@/db/schema";
import { createSite } from "@/lib/sites/repo";

export async function seedSite(db: Db, domain = "example.com") {
  const [team] = await db.insert(teams).values({ name: "Test team" }).returning();
  const { site, publicKey, secretKey } = await createSite(db, {
    teamId: team.id,
    domain,
    robotsTxt: "User-agent: GPTBot\nDisallow: /private",
    robotsFetchedAt: new Date(),
    llmsPaths: [],
  });
  return { team, site, publicKey, secretKey };
}
```

Move the two new imports to the top of the file with the existing ones.

- [ ] **Step 3: Write the database test**

`src/lib/sites/repo.dbtest.ts`:

```ts
// src/lib/sites/repo.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { teams } from "@/db/schema";
import { freshTestDb, seedSite } from "@/test/db";
import { createSite, findSiteByPublicKey, findSiteBySecretKey, getSite, SiteExistsError } from "./repo";

let db: Db;
let pool: Pool;
before(async () => ({ db, pool } = await freshTestDb()));
after(() => pool.end());

test("finds a site by either key; the secret is stored only as a hash", async () => {
  const { site, publicKey, secretKey } = await seedSite(db, "keys.example");
  assert.equal((await findSiteByPublicKey(db, publicKey))?.id, site.id);
  assert.equal((await findSiteBySecretKey(db, secretKey))?.id, site.id);
  assert.equal(await findSiteBySecretKey(db, "sk_wrong"), null);
  const { rows } = await pool.query("SELECT secret_key_hash FROM sites WHERE id = $1", [site.id]);
  assert.notEqual(rows[0].secret_key_hash, secretKey);
});

test("the same domain twice in one team is refused", async () => {
  const { team } = await seedSite(db, "dupe.example");
  await assert.rejects(
    createSite(db, { teamId: team.id, domain: "dupe.example", robotsTxt: null, robotsFetchedAt: null, llmsPaths: [] }),
    SiteExistsError,
  );
});

test("getSite does not return another team's site", async () => {
  const { site } = await seedSite(db, "mine.example");
  const [other] = await db.insert(teams).values({ name: "Other" }).returning();
  assert.equal(await getSite(db, other.id, site.id), null);
});
```

- [ ] **Step 4: Run tests**

Run: `npm test && npm run test:db` — Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(sites): domains, keys, storage, robots and llms fetch"
```

---

### Task 11: The intake endpoint

**Files:**
- Create: `src/lib/ingest/rate-limit.ts`, `src/lib/ingest/client-ip.ts`, `src/lib/ingest/store.ts`, `src/lib/ingest/site-cache.ts`, `src/lib/ingest/handler.ts`, `src/lib/ingest/deps.ts`, `src/lib/agent-detect/runtime.ts`
- Create: `src/app/api/collect/route.ts`, `src/app/api/health/route.ts`
- Test: `src/lib/ingest/rate-limit.test.ts`, `src/lib/ingest/client-ip.test.ts`, `src/lib/ingest/handler.dbtest.ts`

**Interfaces:**
- Consumes: everything from Tasks 2 to 10.
- Produces: `createRateLimiter(opts: { ratePerSec: number; burst: number; now?: () => number }): RateLimiter`, `type RateLimiter = { take(key: string): boolean }`; `clientIp(headers: Headers): string | null`; `insertEvents(db, rows: EventRow[]): Promise<void>`, `bumpAiReferral(db, r: { teamId: string; siteId: string; day: string; source: string; landingPath: string }): Promise<void>`; `toSiteContext(row: SiteRow): SiteContext`, `createSiteCache(load: (key: string) => Promise<SiteRow | null>, ttlMs?: number): (key: string) => Promise<SiteContext | null>`; `type IngestDeps`, `handleCollect(req: Request, deps: IngestDeps): Promise<Response>`, `handleCollectOptions(req: Request): Response`; `ingestDeps(): IngestDeps`; `currentAsnLookup(): AsnLookup`, `startAsnLoad(dataDir: string): Promise<void>`, `rangeIndexCache(db: Db, ttlMs?: number): () => Promise<RangeIndex>`.

- [ ] **Step 1: Write the failing unit tests**

`src/lib/ingest/rate-limit.test.ts`:

```ts
// src/lib/ingest/rate-limit.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRateLimiter } from "./rate-limit";

test("allows the burst, refuses the next, refills over time, per key", () => {
  let t = 0;
  const limiter = createRateLimiter({ ratePerSec: 2, burst: 2, now: () => t });
  assert.equal(limiter.take("a"), true);
  assert.equal(limiter.take("a"), true);
  assert.equal(limiter.take("a"), false);
  assert.equal(limiter.take("b"), true, "other sites are unaffected");
  t = 500;
  assert.equal(limiter.take("a"), true, "one token back after half a second");
  assert.equal(limiter.take("a"), false);
});
```

`src/lib/ingest/client-ip.test.ts`:

```ts
// src/lib/ingest/client-ip.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { clientIp } from "./client-ip";

const h = (init: Record<string, string>) => new Headers(init);

test("the first X-Forwarded-For entry wins", () => {
  assert.equal(clientIp(h({ "x-forwarded-for": " 81.17.42.9 , 10.0.0.1" })), "81.17.42.9");
});

test("garbage falls back to X-Real-IP, then to null", () => {
  assert.equal(clientIp(h({ "x-forwarded-for": "unknown", "x-real-ip": "2001:db8::1" })), "2001:db8::1");
  assert.equal(clientIp(h({ "x-forwarded-for": "unknown" })), null);
  assert.equal(clientIp(h({})), null);
});

test("IPv4-mapped addresses come out as IPv4", () => {
  assert.equal(clientIp(h({ "x-forwarded-for": "::ffff:81.17.42.9" })), "81.17.42.9");
});
```

Run: `npm test` — Expected: FAIL, modules missing.

- [ ] **Step 2: Implement the small pieces**

`src/lib/ingest/rate-limit.ts`:

```ts
// src/lib/ingest/rate-limit.ts
// In-memory token bucket per site. Each app process has its own buckets.
export type RateLimiter = { take(key: string): boolean };

export function createRateLimiter(opts: { ratePerSec: number; burst: number; now?: () => number }): RateLimiter {
  const now = opts.now ?? Date.now;
  const buckets = new Map<string, { tokens: number; at: number }>();
  return {
    take(key) {
      const t = now();
      const b = buckets.get(key) ?? { tokens: opts.burst, at: t };
      b.tokens = Math.min(opts.burst, b.tokens + ((t - b.at) / 1000) * opts.ratePerSec);
      b.at = t;
      buckets.set(key, b);
      if (b.tokens < 1) return false;
      b.tokens -= 1;
      return true;
    },
  };
}
```

`src/lib/ingest/client-ip.ts`:

```ts
// src/lib/ingest/client-ip.ts
// Radar runs behind Caddy, which sets X-Forwarded-For.
import { normalizeIp } from "@/lib/agent-detect/ip";

export function clientIp(headers: Headers): string | null {
  const first = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return normalizeIp(first) ?? normalizeIp(headers.get("x-real-ip"));
}
```

`src/lib/ingest/store.ts`:

```ts
// src/lib/ingest/store.ts
import { sql } from "drizzle-orm";
import type { Db } from "@/db";
import { agentEvents } from "@/db/events";
import { aiReferrals } from "@/db/schema";
import type { EventRow } from "./enrich";

export async function insertEvents(db: Db, rows: EventRow[]): Promise<void> {
  if (rows.length > 0) await db.insert(agentEvents).values(rows);
}

export async function bumpAiReferral(
  db: Db,
  r: { teamId: string; siteId: string; day: string; source: string; landingPath: string },
): Promise<void> {
  await db
    .insert(aiReferrals)
    .values({ ...r, count: 1 })
    .onConflictDoUpdate({
      target: [aiReferrals.siteId, aiReferrals.day, aiReferrals.source, aiReferrals.landingPath],
      set: { count: sql`${aiReferrals.count} + 1` },
    });
}
```

`src/lib/ingest/site-cache.ts`:

```ts
// src/lib/ingest/site-cache.ts
import { parseRobots } from "@/lib/agent-detect/robots";
import type { SiteRow } from "@/lib/sites/repo";
import type { SiteContext } from "./enrich";

export function toSiteContext(row: SiteRow): SiteContext {
  return {
    id: row.id,
    teamId: row.teamId,
    domain: row.domain,
    robots: row.robotsTxt === null ? null : parseRobots(row.robotsTxt),
    llmsPaths: row.llmsPaths,
  };
}

export function createSiteCache(
  load: (key: string) => Promise<SiteRow | null>,
  ttlMs = 60_000,
  now: () => number = Date.now,
): (key: string) => Promise<SiteContext | null> {
  const cache = new Map<string, { at: number; value: SiteContext | null }>();
  return async (key) => {
    const hit = cache.get(key);
    if (hit && now() - hit.at < ttlMs) return hit.value;
    const row = await load(key);
    const value = row ? toSiteContext(row) : null;
    if (cache.size > 10_000) cache.clear();
    cache.set(key, { at: now(), value });
    return value;
  };
}
```

`src/lib/agent-detect/runtime.ts`:

```ts
// src/lib/agent-detect/runtime.ts
import type { Db } from "@/db";
import { loadAsnLookup, NO_ASN, type AsnLookup } from "./asn";
import { loadRangeIndex } from "./ip-lists";
import { buildRangeIndex, type RangeIndex } from "./ranges";

let asnLookup: AsnLookup = NO_ASN;
let asnLoading: Promise<void> | null = null;

export function currentAsnLookup(): AsnLookup {
  return asnLookup;
}

export function startAsnLoad(dataDir: string): Promise<void> {
  asnLoading ??= loadAsnLookup(dataDir)
    .then((lookup) => {
      asnLookup = lookup;
    })
    .catch((err) => {
      console.error("ASN dataset could not be loaded", err);
    });
  return asnLoading;
}

export function rangeIndexCache(db: Db, ttlMs = 10 * 60_000): () => Promise<RangeIndex> {
  let at = 0;
  let value: Promise<RangeIndex> | null = null;
  return () => {
    const n = Date.now();
    if (!value || n - at > ttlMs) {
      at = n;
      value = loadRangeIndex(db).catch((err) => {
        console.error("IP ranges could not be loaded", err);
        return buildRangeIndex([]);
      });
    }
    return value;
  };
}
```

- [ ] **Step 3: Write the failing handler test**

`src/lib/ingest/handler.dbtest.ts`:

```ts
// src/lib/ingest/handler.dbtest.ts
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import type { AsnLookup } from "@/lib/agent-detect/asn";
import { buildRangeIndex } from "@/lib/agent-detect/ranges";
import { findSiteByPublicKey, findSiteBySecretKey } from "@/lib/sites/repo";
import { freshTestDb, seedSite } from "@/test/db";
import { handleCollect, handleCollectOptions, type IngestDeps } from "./handler";
import { createRateLimiter } from "./rate-limit";
import { toSiteContext } from "./site-cache";

let db: Db;
let pool: Pool;
let site: { id: string; publicKey: string; secretKey: string };

before(async () => {
  ({ db, pool } = await freshTestDb());
  const seeded = await seedSite(db, "example.com");
  site = { id: seeded.site.id, publicKey: seeded.publicKey, secretKey: seeded.secretKey };
});
after(() => pool.end());
beforeEach(() => pool.query("DELETE FROM agent_events; DELETE FROM ai_referrals;"));

const asn: AsnLookup = (ip) => (ip.startsWith("81.") ? { asn: 3320, org: "DTAG Internet service provider operations", country: "DE" } : null);

function deps(overrides: Partial<IngestDeps> = {}): IngestDeps {
  return {
    db,
    config: { threshold: 70, aiReferrals: true },
    sitesByPublicKey: async (k) => {
      const r = await findSiteByPublicKey(db, k);
      return r ? toSiteContext(r) : null;
    },
    sitesBySecretKey: async (k) => {
      const r = await findSiteBySecretKey(db, k);
      return r ? toSiteContext(r) : null;
    },
    ranges: async () => buildRangeIndex([{ agent: "GPTBot", cidr: "20.171.206.0/24" }]),
    asn: () => asn,
    salt: async () => "test-salt",
    limiter: createRateLimiter({ ratePerSec: 100, burst: 100 }),
    ensurePartitions: async () => {},
    now: () => new Date(),
    ...overrides,
  };
}

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://radar.test/api/collect", {
    method: "POST",
    headers: { "content-type": "text/plain", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const snippet = (events = 1, score = 90) => ({
  kind: "snippet",
  key: site.publicKey,
  score,
  agentHint: "Playwright",
  fingerprint: { tz: "UTC" },
  events: Array.from({ length: events }, () => ({ type: "pageview", t: Date.now(), path: "/pricing", data: {} })),
});

const serverHit = { t: Date.now(), method: "GET", path: "/private/a", ip: "20.171.206.5", headers: { "user-agent": "GPTBot/1.2" }, status: 200, bytes: 10, ttfbMs: 5, cf: null };

const count = async () => (await pool.query("SELECT count(*)::int AS n FROM agent_events")).rows[0].n as number;

test("a server batch with the secret key is stored and verified", async () => {
  const res = await handleCollect(post({ kind: "server", source: "worker", hits: [serverHit] }, { authorization: `Bearer ${site.secretKey}` }), deps());
  assert.equal(res.status, 202);
  const { rows } = await pool.query("SELECT agent, verification, robots_allowed, source FROM agent_events");
  assert.deepEqual(rows, [{ agent: "GPTBot", verification: "verified", robots_allowed: false, source: "worker" }]);
});

test("an unknown secret key is 401", async () => {
  const res = await handleCollect(post({ kind: "server", source: "worker", hits: [serverHit] }, { authorization: "Bearer sk_nope" }), deps());
  assert.equal(res.status, 401);
  assert.equal(await count(), 0);
});

test("the snippet is accepted from www and gets a CORS header", async () => {
  const res = await handleCollect(post(snippet(), { origin: "https://www.example.com", "x-forwarded-for": "81.17.42.9, 10.0.0.1", "user-agent": "Mozilla/5.0 HeadlessChrome/131" }), deps());
  assert.equal(res.status, 202);
  assert.equal(res.headers.get("access-control-allow-origin"), "https://www.example.com");
  const { rows } = await pool.query("SELECT category, verification, ip, country FROM agent_events");
  assert.deepEqual(rows, [{ category: "browser_agent", verification: "likely", ip: "81.17.42.0/24", country: "DE" }]);
});

test("the snippet from a lookalike origin is 403", async () => {
  const res = await handleCollect(post(snippet(), { origin: "https://evil-example.com" }), deps());
  assert.equal(res.status, 403);
  assert.equal(await count(), 0);
});

test("51 events, invalid JSON, and bodies over 64 KB are 400", async () => {
  const origin = { origin: "https://example.com" };
  assert.equal((await handleCollect(post(snippet(51), origin), deps())).status, 400);
  assert.equal((await handleCollect(post("{nope", origin), deps())).status, 400);
  const big = snippet(1);
  (big.events[0] as { data: unknown }).data = { pad: "x".repeat(70_000) };
  assert.equal((await handleCollect(post(big, origin), deps())).status, 400);
  assert.equal(await count(), 0);
});

test("a snippet batch below the threshold is accepted but not stored", async () => {
  const res = await handleCollect(post(snippet(1, 40), { origin: "https://example.com" }), deps());
  assert.equal(res.status, 202);
  assert.equal(await count(), 0);
});

test("AI referrals are counted, and dropped when the setting is off", async () => {
  const body = { kind: "ai_referral", key: site.publicKey, source: "chatgpt", path: "/menu?utm_source=chatgpt.com" };
  const origin = { origin: "https://example.com" };
  await handleCollect(post(body, origin), deps());
  await handleCollect(post(body, origin), deps());
  let { rows } = await pool.query("SELECT source, landing_path, count FROM ai_referrals");
  assert.deepEqual(rows, [{ source: "chatgpt", landing_path: "/menu", count: 2 }]);

  await pool.query("DELETE FROM ai_referrals");
  await handleCollect(post(body, origin), deps({ config: { threshold: 70, aiReferrals: false } }));
  ({ rows } = await pool.query("SELECT * FROM ai_referrals"));
  assert.equal(rows.length, 0);
});

test("over the rate limit is 429", async () => {
  const d = deps({ limiter: createRateLimiter({ ratePerSec: 0.001, burst: 1 }) });
  const origin = { origin: "https://example.com" };
  assert.equal((await handleCollect(post(snippet(), origin), d)).status, 202);
  assert.equal((await handleCollect(post(snippet(), origin), d)).status, 429);
});

test("OPTIONS echoes the origin", () => {
  const res = handleCollectOptions(new Request("http://radar.test/api/collect", { method: "OPTIONS", headers: { origin: "https://example.com" } }));
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("access-control-allow-origin"), "https://example.com");
});
```

Run: `npm run test:db` — Expected: FAIL, `Cannot find module './handler'`.

- [ ] **Step 4: Implement the handler, deps, and routes**

`src/lib/ingest/handler.ts`:

```ts
// src/lib/ingest/handler.ts
import type { Db } from "@/db";
import type { AsnLookup } from "@/lib/agent-detect/asn";
import type { RangeIndex } from "@/lib/agent-detect/ranges";
import { originMatchesDomain } from "@/lib/sites/domain";
import { clientIp } from "./client-ip";
import { enrichServerBatch, enrichSnippetBatch, type EnrichContext, type SiteContext } from "./enrich";
import type { RateLimiter } from "./rate-limit";
import { collectBodySchema, MAX_BODY_BYTES, type CollectBody } from "./schema";
import { bumpAiReferral, insertEvents } from "./store";
import { utcDay } from "./visit";

export type IngestDeps = {
  db: Db;
  config: { threshold: number; aiReferrals: boolean };
  sitesByPublicKey: (key: string) => Promise<SiteContext | null>;
  sitesBySecretKey: (key: string) => Promise<SiteContext | null>;
  ranges: () => Promise<RangeIndex>;
  asn: () => AsnLookup;
  salt: (now: Date) => Promise<string>;
  limiter: RateLimiter;
  ensurePartitions: (now: Date) => Promise<void>;
  now: () => Date;
};

function reply(status: number, body: unknown, origin: string | null = null): Response {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (origin) {
    headers["access-control-allow-origin"] = origin;
    headers["access-control-allow-credentials"] = "true";
    headers.vary = "Origin";
  }
  return new Response(JSON.stringify(body), { status, headers });
}

async function enrichContext(site: SiteContext, deps: IngestDeps, now: Date): Promise<EnrichContext> {
  const [ranges, salt] = await Promise.all([deps.ranges(), deps.salt(now)]);
  return { site, ranges, asn: deps.asn(), salt, now };
}

export async function handleCollect(req: Request, deps: IngestDeps): Promise<Response> {
  const text = await req.text();
  if (Buffer.byteLength(text) > MAX_BODY_BYTES) return reply(400, { error: "too_large" });

  let body: CollectBody;
  try {
    const parsed = collectBodySchema.safeParse(JSON.parse(text));
    if (!parsed.success) return reply(400, { error: "invalid" });
    body = parsed.data;
  } catch {
    return reply(400, { error: "invalid_json" });
  }

  const now = deps.now();

  if (body.kind === "server") {
    const auth = req.headers.get("authorization") ?? "";
    const key = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    const site = key.startsWith("sk_") ? await deps.sitesBySecretKey(key) : null;
    if (!site) return reply(401, { error: "unknown_key" });
    if (!deps.limiter.take(site.id)) return reply(429, { error: "rate_limited" });
    const rows = enrichServerBatch(body, await enrichContext(site, deps, now));
    await deps.ensurePartitions(now);
    await insertEvents(deps.db, rows);
    return reply(202, { accepted: rows.length });
  }

  const origin = req.headers.get("origin");
  const site = await deps.sitesByPublicKey(body.key);
  if (!site) return reply(401, { error: "unknown_key" });
  if (!originMatchesDomain(origin, site.domain)) return reply(403, { error: "origin_mismatch" });
  if (!deps.limiter.take(site.id)) return reply(429, { error: "rate_limited" }, origin);

  if (body.kind === "ai_referral") {
    // Anonymous count only: no IP, no visit ID, no fingerprint.
    if (!deps.config.aiReferrals) return reply(202, { accepted: 0 }, origin);
    await bumpAiReferral(deps.db, {
      teamId: site.teamId,
      siteId: site.id,
      day: utcDay(now),
      source: body.source,
      landingPath: body.path.split(/[?#]/)[0] || "/",
    });
    return reply(202, { accepted: 1 }, origin);
  }

  // A cached old snippet could send with a lower threshold than the server's.
  if (body.score < deps.config.threshold) return reply(202, { accepted: 0 }, origin);

  const rows = enrichSnippetBatch(
    body,
    { ip: clientIp(req.headers), userAgent: req.headers.get("user-agent") ?? "" },
    await enrichContext(site, deps, now),
  );
  await deps.ensurePartitions(now);
  await insertEvents(deps.db, rows);
  return reply(202, { accepted: rows.length }, origin);
}

export function handleCollectOptions(req: Request): Response {
  const origin = req.headers.get("origin");
  return new Response(null, {
    status: 204,
    headers: {
      ...(origin ? { "access-control-allow-origin": origin, "access-control-allow-credentials": "true", vary: "Origin" } : {}),
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "content-type",
      "access-control-max-age": "86400",
    },
  });
}
```

`src/lib/ingest/deps.ts`:

```ts
// src/lib/ingest/deps.ts
import { db } from "@/db";
import { createPartitionGuard } from "@/db/partitions";
import { currentAsnLookup, rangeIndexCache, startAsnLoad } from "@/lib/agent-detect/runtime";
import { env } from "@/lib/env";
import { findSiteByPublicKey, findSiteBySecretKey } from "@/lib/sites/repo";
import type { IngestDeps } from "./handler";
import { createRateLimiter } from "./rate-limit";
import { createSiteCache } from "./site-cache";
import { createSaltCache, getDailySalt } from "./visit";

let deps: IngestDeps | undefined;

export function ingestDeps(): IngestDeps {
  if (deps) return deps;
  const database = db();
  const e = env();
  void startAsnLoad(e.DATA_DIR);
  deps = {
    db: database,
    config: { threshold: e.DETECTION_THRESHOLD, aiReferrals: e.AI_REFERRALS === "on" },
    sitesByPublicKey: createSiteCache((k) => findSiteByPublicKey(database, k)),
    sitesBySecretKey: createSiteCache((k) => findSiteBySecretKey(database, k)),
    ranges: rangeIndexCache(database),
    asn: currentAsnLookup,
    salt: createSaltCache((now) => getDailySalt(database, now)),
    limiter: createRateLimiter({ ratePerSec: 100, burst: 100 }),
    ensurePartitions: createPartitionGuard(database),
    now: () => new Date(),
  };
  return deps;
}
```

`src/app/api/collect/route.ts`:

```ts
// src/app/api/collect/route.ts
import { ingestDeps } from "@/lib/ingest/deps";
import { handleCollect, handleCollectOptions } from "@/lib/ingest/handler";

export async function POST(req: Request) {
  try {
    return await handleCollect(req, ingestDeps());
  } catch (err) {
    console.error("collect failed", err);
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}

export function OPTIONS(req: Request) {
  return handleCollectOptions(req);
}
```

`src/app/api/health/route.ts`:

```ts
// src/app/api/health/route.ts
import { sql } from "drizzle-orm";
import { db } from "@/db";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await db().execute(sql`select 1`);
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false }, { status: 503 });
  }
}
```

- [ ] **Step 5: Run tests and a manual smoke check**

Run: `npm test && npm run test:db` — Expected: all pass.

Run: `npm run dev` in one terminal, then `curl -s localhost:3000/api/health` — Expected: `{"ok":true}`. Then `curl -s -X POST localhost:3000/api/collect -d '{}'` — Expected: `{"error":"invalid"}`. Stop the dev server.

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat(ingest): POST /api/collect with keys, origin checks, limits, health route"
```

---

### Task 12: Snippet core: scoring, behaviour, session, AI sources

**Files:**
- Create: `snippet/src/types.ts`, `snippet/src/score.ts`, `snippet/src/behaviour.ts`, `snippet/src/session.ts`, `snippet/src/ai-source.ts`
- Test: `snippet/src/score.test.ts`, `snippet/src/behaviour.test.ts`, `snippet/src/session.test.ts`, `snippet/src/ai-source.test.ts`
- Modify: `package.json` (`test` script)

**Interfaces:**
- Produces: `type EventType`, `type RadarEvent = { type: EventType; t: number; path: string; data: Record<string, unknown> }`, `type StaticSignals`, `type AiSource`, `type Config = { endpoint: string; threshold: number; aiReferrals: boolean }`; `scoreStatic(s: StaticSignals): number`, `agentHint(s: StaticSignals, userAgent: string): string | null`; `createBehaviour(): Behaviour` with `move(t)`, `click(c: ClickInput)`, `scroll(y: number, trusted: boolean)`, `key(t: number, trusted: boolean)`, `signals()`, `score()`; `createSession(o: SessionOptions): Session` with `push(e)`, `updateBehaviour(points, signals)`, `flush()`, `end()`, `state()`; `WATCH_MS = 20000`; `detectAiSource(referrer: string, landingUrl: string): AiSource | null`.

The snippet folder must not import from `src/` (it is bundled for browsers). Types are duplicated on purpose; the intake schema in Task 9 is the contract.

- [ ] **Step 1: Write the failing tests**

```bash
npm pkg set scripts.test="tsx --test \"src/**/*.test.ts\" \"snippet/**/*.test.ts\""
```

`snippet/src/score.test.ts`:

```ts
// snippet/src/score.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { agentHint, scoreStatic } from "./score";
import type { StaticSignals } from "./types";

const human: StaticSignals = {
  webdriver: false,
  uaHeadless: false,
  automationGlobals: [],
  softwareRenderer: null,
  languagesEmpty: false,
  pluginsEmptyDesktop: false,
  automationWindow: false,
  notificationQuirk: false,
};

test("a recorded human session scores 0", () => {
  assert.equal(scoreStatic(human), 0);
});

test("a recorded headless Playwright session scores 100", () => {
  const playwright: StaticSignals = { ...human, webdriver: true, uaHeadless: true, automationGlobals: ["__playwright__binding__"], softwareRenderer: "ANGLE (Google, SwiftShader)", automationWindow: true };
  assert.equal(scoreStatic(playwright), 100);
});

test("each weight matches the spec", () => {
  assert.equal(scoreStatic({ ...human, webdriver: true }), 60);
  assert.equal(scoreStatic({ ...human, automationGlobals: ["cdc_x"] }), 50);
  assert.equal(scoreStatic({ ...human, softwareRenderer: "llvmpipe" }), 25);
  assert.equal(scoreStatic({ ...human, languagesEmpty: true }), 20);
  assert.equal(scoreStatic({ ...human, notificationQuirk: true }), 15);
  assert.equal(scoreStatic({ ...human, pluginsEmptyDesktop: true, automationWindow: true }), 20);
});

test("agentHint names the tool", () => {
  assert.equal(agentHint({ ...human, automationGlobals: ["__playwright__binding__"] }, ""), "Playwright");
  assert.equal(agentHint({ ...human, automationGlobals: ["$cdc_asdjflasutopfhvcZLmcfl_"] }, ""), "Selenium");
  assert.equal(agentHint(human, "Mozilla/5.0 HeadlessChrome/131"), "HeadlessChrome");
  assert.equal(agentHint(human, "Mozilla/5.0 Chrome/131"), null);
});
```

`snippet/src/behaviour.test.ts`:

```ts
// snippet/src/behaviour.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { createBehaviour } from "./behaviour";

const rect = { left: 100, top: 100, width: 50, height: 20 };

test("a click without pointer movement in the last 2 seconds adds 25", () => {
  const b = createBehaviour();
  b.move(0);
  b.click({ t: 3000, x: 110, y: 105, rect, trusted: true });
  assert.equal(b.signals().clickWithoutPointer, true);
  assert.equal(b.score(), 25);
});

test("two clicks dead centre add 20", () => {
  const b = createBehaviour();
  b.move(0);
  b.click({ t: 100, x: 125, y: 110, rect, trusted: true });
  assert.equal(b.score(), 0);
  b.click({ t: 200, x: 125.5, y: 110, rect, trusted: true });
  assert.equal(b.score(), 20);
});

test("untrusted events add 30", () => {
  const b = createBehaviour();
  b.scroll(100, false);
  assert.equal(b.score(), 30);
});

test("three identical scroll jumps add 15", () => {
  const b = createBehaviour();
  for (const y of [0, 500, 1000, 1500]) b.scroll(y, true);
  assert.equal(b.signals().uniformScroll, true);
  assert.equal(b.score(), 15);
});

test("five keystrokes under 15 ms apart add 25", () => {
  const b = createBehaviour();
  for (const t of [0, 10, 20, 30, 40]) b.key(t, true);
  assert.equal(b.score(), 25);
  const human = createBehaviour();
  for (const t of [0, 120, 260, 380, 520]) human.key(t, true);
  assert.equal(human.score(), 0);
});
```

`snippet/src/session.test.ts`:

```ts
// snippet/src/session.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSession, WATCH_MS, type SessionOptions } from "./session";
import type { RadarEvent } from "./types";

function setup(overrides: Partial<SessionOptions> = {}) {
  const sent: Record<string, unknown>[] = [];
  let timer: { fn: () => void; ms: number } | null = null;
  let fingerprintCalls = 0;
  const session = createSession({
    config: { endpoint: "https://radar.test/api/collect", threshold: 70, aiReferrals: true },
    key: "pk_test",
    staticScore: 0,
    agentHint: null,
    fingerprint: () => {
      fingerprintCalls++;
      return { tz: "UTC" };
    },
    signals: { webdriver: false },
    aiSource: null,
    landingPath: "/menu",
    send: (body) => sent.push(JSON.parse(body)),
    setTimer: (fn, ms) => {
      timer = { fn, ms };
    },
    ...overrides,
  });
  return { session, sent, fireTimer: () => timer?.fn(), timerMs: () => timer?.ms, fingerprintCalls: () => fingerprintCalls };
}

const ev = (i = 0): RadarEvent => ({ type: "pageview", t: i, path: "/", data: {} });

test("a high static score sends right away, fingerprint only in the first batch", () => {
  const { session, sent } = setup({ staticScore: 100 });
  assert.equal(session.state(), "agent");
  session.push(ev());
  session.flush();
  session.push(ev(1));
  session.flush();
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0].fingerprint, { tz: "UTC" });
  assert.equal(sent[1].fingerprint, undefined);
  assert.equal(sent[0].kind, "snippet");
});

test("while watching nothing is sent; crossing the threshold sends the buffer", () => {
  const { session, sent } = setup({ staticScore: 50 });
  session.push(ev());
  session.flush();
  assert.equal(sent.length, 0);
  session.updateBehaviour(25, { clickWithoutPointer: true });
  assert.equal(session.state(), "agent");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].score, 75);
  assert.deepEqual(sent[0].signals, { webdriver: false, clickWithoutPointer: true });
});

test("a human sends nothing and the fingerprint is never computed", () => {
  const { session, sent, fireTimer, timerMs, fingerprintCalls } = setup();
  assert.equal(timerMs(), WATCH_MS);
  session.push(ev());
  fireTimer();
  session.push(ev(1));
  session.end();
  assert.equal(session.state(), "human");
  assert.equal(sent.length, 0);
  assert.equal(fingerprintCalls(), 0);
});

test("a human from an AI answer sends exactly one ai_referral and nothing else", () => {
  const { session, sent, fireTimer } = setup({ aiSource: "chatgpt" });
  session.push(ev());
  fireTimer();
  session.end();
  assert.deepEqual(sent, [{ kind: "ai_referral", key: "pk_test", source: "chatgpt", path: "/menu" }]);
});

test("leaving before the 20 seconds is treated as human", () => {
  const { session, sent } = setup({ aiSource: "perplexity" });
  session.end();
  assert.equal(session.state(), "human");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].kind, "ai_referral");
});

test("AI referrals switched off send nothing", () => {
  const { session, sent, fireTimer } = setup({ aiSource: "chatgpt", config: { endpoint: "x", threshold: 70, aiReferrals: false } });
  fireTimer();
  assert.equal(sent.length, 0);
});

test("batches split at 50 events and the buffer stops at 200", () => {
  const { session, sent } = setup({ staticScore: 50 });
  for (let i = 0; i < 250; i++) session.push(ev(i));
  session.updateBehaviour(30, {});
  assert.deepEqual(sent.map((b) => (b.events as unknown[]).length), [50, 50, 50, 50]);
});
```

`snippet/src/ai-source.test.ts`:

```ts
// snippet/src/ai-source.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { detectAiSource } from "./ai-source";

test("referrers from AI tools", () => {
  assert.equal(detectAiSource("https://chatgpt.com/", "https://example.com/"), "chatgpt");
  assert.equal(detectAiSource("https://chat.openai.com/c/1", "https://example.com/"), "chatgpt");
  assert.equal(detectAiSource("https://www.perplexity.ai/search", "https://example.com/"), "perplexity");
  assert.equal(detectAiSource("https://claude.ai/chat/1", "https://example.com/"), "claude");
  assert.equal(detectAiSource("https://gemini.google.com/app", "https://example.com/"), "gemini");
  assert.equal(detectAiSource("https://copilot.microsoft.com/", "https://example.com/"), "copilot");
});

test("utm_source wins and the referrer may be empty", () => {
  assert.equal(detectAiSource("", "https://example.com/menu?utm_source=chatgpt.com"), "chatgpt");
  assert.equal(detectAiSource("https://google.com/", "https://example.com/?utm_source=perplexity"), "perplexity");
});

test("everything else is null", () => {
  assert.equal(detectAiSource("https://google.com/", "https://example.com/"), null);
  assert.equal(detectAiSource("https://notchatgpt.com/", "https://example.com/"), null);
  assert.equal(detectAiSource("garbage", "garbage"), null);
});
```

Run: `npm test` — Expected: FAIL, snippet modules missing.

- [ ] **Step 2: Implement**

`snippet/src/types.ts`:

```ts
// snippet/src/types.ts
// Mirrors src/lib/ingest/schema.ts; the snippet is bundled on its own.
export type EventType = "pageview" | "scroll" | "click" | "pointer" | "keys" | "form" | "select" | "copy" | "visibility" | "focus" | "leave";

export type RadarEvent = { type: EventType; t: number; path: string; data: Record<string, unknown> };

export type StaticSignals = {
  webdriver: boolean;
  uaHeadless: boolean;
  automationGlobals: string[];
  softwareRenderer: string | null;
  languagesEmpty: boolean;
  pluginsEmptyDesktop: boolean;
  automationWindow: boolean;
  notificationQuirk: boolean;
};

export type AiSource = "chatgpt" | "perplexity" | "claude" | "gemini" | "copilot";

export type Config = { endpoint: string; threshold: number; aiReferrals: boolean };
```

`snippet/src/score.ts`:

```ts
// snippet/src/score.ts
import type { StaticSignals } from "./types";

export function scoreStatic(s: StaticSignals): number {
  let n = 0;
  if (s.webdriver) n += 60;
  if (s.uaHeadless) n += 60;
  if (s.automationGlobals.length > 0) n += 50;
  if (s.softwareRenderer) n += 25;
  if (s.languagesEmpty) n += 20;
  if (s.pluginsEmptyDesktop) n += 10;
  if (s.automationWindow) n += 10;
  if (s.notificationQuirk) n += 15;
  return Math.min(100, n);
}

export function agentHint(s: StaticSignals, userAgent: string): string | null {
  const g = s.automationGlobals.join(" ");
  if (/playwright|__pw/i.test(g)) return "Playwright";
  if (/puppeteer/i.test(g)) return "Puppeteer";
  if (/selenium|cdc_|webdriver|fxdriver/i.test(g)) return "Selenium";
  if (/HeadlessChrome/.test(userAgent)) return "HeadlessChrome";
  return null;
}
```

`snippet/src/behaviour.ts`:

```ts
// snippet/src/behaviour.ts
export type ClickInput = {
  t: number;
  x: number;
  y: number;
  rect: { left: number; top: number; width: number; height: number };
  trusted: boolean;
};

export type BehaviourSignals = {
  clickWithoutPointer: boolean;
  centreClicks: number;
  untrusted: boolean;
  uniformScroll: boolean;
  fastKeys: boolean;
};

export type Behaviour = {
  move(t: number): void;
  click(c: ClickInput): void;
  scroll(y: number, trusted: boolean): void;
  key(t: number, trusted: boolean): void;
  signals(): BehaviourSignals;
  score(): number;
};

export function createBehaviour(): Behaviour {
  let lastMove = -Infinity;
  let clickWithoutPointer = false;
  let centreClicks = 0;
  let untrusted = false;
  let lastY: number | null = null;
  let lastDelta = -1;
  let sameDeltas = 0;
  let uniformScroll = false;
  let lastKey = -Infinity;
  let fastRun = 0;
  let fastKeys = false;

  const signals = (): BehaviourSignals => ({ clickWithoutPointer, centreClicks, untrusted, uniformScroll, fastKeys });

  return {
    move(t) {
      lastMove = t;
    },
    click(c) {
      if (!c.trusted) untrusted = true;
      if (c.t - lastMove > 2000) clickWithoutPointer = true;
      const cx = c.rect.left + c.rect.width / 2;
      const cy = c.rect.top + c.rect.height / 2;
      if (Math.abs(c.x - cx) <= 1 && Math.abs(c.y - cy) <= 1) centreClicks++;
    },
    scroll(y, trusted) {
      if (!trusted) untrusted = true;
      if (lastY !== null && y !== lastY) {
        const delta = Math.abs(y - lastY);
        sameDeltas = delta === lastDelta ? sameDeltas + 1 : 1;
        lastDelta = delta;
        if (sameDeltas >= 3) uniformScroll = true;
      }
      lastY = y;
    },
    key(t, trusted) {
      if (!trusted) untrusted = true;
      fastRun = t - lastKey < 15 ? fastRun + 1 : 0;
      lastKey = t;
      if (fastRun >= 4) fastKeys = true;
    },
    signals,
    score() {
      const s = signals();
      return (s.clickWithoutPointer ? 25 : 0) + (s.centreClicks >= 2 ? 20 : 0) + (s.untrusted ? 30 : 0) + (s.uniformScroll ? 15 : 0) + (s.fastKeys ? 25 : 0);
    },
  };
}
```

`snippet/src/session.ts`:

```ts
// snippet/src/session.ts
// Privacy rule: nothing leaves the browser until the score reaches the
// threshold. A visitor still below it after WATCH_MS is human: the buffer is
// dropped, and at most one anonymous ai_referral count is sent.
import type { AiSource, Config, RadarEvent } from "./types";

export const WATCH_MS = 20_000;
const BUFFER_CAP = 200;
const BATCH_SIZE = 50;

export type SessionOptions = {
  config: Config;
  key: string;
  staticScore: number;
  agentHint: string | null;
  fingerprint: () => Record<string, unknown>;
  signals: Record<string, unknown>;
  aiSource: AiSource | null;
  landingPath: string;
  send: (body: string) => void;
  setTimer: (fn: () => void, ms: number) => void;
};

export type Session = {
  push(e: RadarEvent): void;
  updateBehaviour(points: number, signals: Record<string, unknown>): void;
  flush(): void;
  end(): void;
  state(): "watching" | "agent" | "human";
};

export function createSession(o: SessionOptions): Session {
  let state: "watching" | "agent" | "human" = o.staticScore >= o.config.threshold ? "agent" : "watching";
  let behaviourScore = 0;
  let behaviourSignals: Record<string, unknown> = {};
  let buffer: RadarEvent[] = [];
  let metaSent = false;
  let referralSent = false;

  const score = () => Math.min(100, o.staticScore + behaviourScore);

  const becomeHuman = () => {
    if (state !== "watching") return;
    state = "human";
    buffer = [];
    if (o.config.aiReferrals && o.aiSource && !referralSent) {
      referralSent = true;
      o.send(JSON.stringify({ kind: "ai_referral", key: o.key, source: o.aiSource, path: o.landingPath }));
    }
  };

  const flush = () => {
    if (state !== "agent") return;
    while (buffer.length > 0) {
      const events = buffer.splice(0, BATCH_SIZE);
      const meta = metaSent ? {} : { fingerprint: o.fingerprint(), signals: { ...o.signals, ...behaviourSignals } };
      metaSent = true;
      o.send(JSON.stringify({ kind: "snippet", key: o.key, score: score(), agentHint: o.agentHint, events, ...meta }));
    }
  };

  if (state === "watching") o.setTimer(becomeHuman, WATCH_MS);

  return {
    push(e) {
      if (state !== "human" && buffer.length < BUFFER_CAP) buffer.push(e);
    },
    updateBehaviour(points, signals) {
      behaviourScore = points;
      behaviourSignals = signals;
      if (state === "watching" && score() >= o.config.threshold) {
        state = "agent";
        flush();
      }
    },
    flush,
    end() {
      if (state === "watching") becomeHuman();
      else flush();
    },
    state: () => state,
  };
}
```

`snippet/src/ai-source.ts`:

```ts
// snippet/src/ai-source.ts
import type { AiSource } from "./types";

const HOSTS: [RegExp, AiSource][] = [
  [/(^|\.)chatgpt\.com$|^chat\.openai\.com$/, "chatgpt"],
  [/(^|\.)perplexity\.ai$/, "perplexity"],
  [/(^|\.)claude\.ai$/, "claude"],
  [/^gemini\.google\.com$/, "gemini"],
  [/^copilot\.microsoft\.com$/, "copilot"],
];

const UTM: Record<string, AiSource> = {
  "chatgpt.com": "chatgpt",
  "chat.openai.com": "chatgpt",
  chatgpt: "chatgpt",
  "perplexity.ai": "perplexity",
  perplexity: "perplexity",
  "claude.ai": "claude",
  claude: "claude",
  "gemini.google.com": "gemini",
  gemini: "gemini",
  "copilot.microsoft.com": "copilot",
  copilot: "copilot",
};

export function detectAiSource(referrer: string, landingUrl: string): AiSource | null {
  try {
    const utm = new URL(landingUrl).searchParams.get("utm_source")?.toLowerCase();
    if (utm && UTM[utm]) return UTM[utm];
  } catch {}
  try {
    const host = new URL(referrer).hostname.toLowerCase();
    for (const [re, source] of HOSTS) if (re.test(host)) return source;
  } catch {}
  return null;
}
```

- [ ] **Step 3: Run tests**

Run: `npm test` — Expected: all pass.

- [ ] **Step 4: Commit**

```bash
git add -A
git commit -m "feat(snippet): detection score, behaviour signals, privacy-first session"
```

---

### Task 13: Snippet in the browser: DOM collection, bundle, `/a.js`, end-to-end test

**Files:**
- Create: `snippet/src/signals.ts`, `snippet/src/collect.ts`, `snippet/src/transport.ts`, `snippet/src/index.ts`
- Create: `scripts/build-snippet.mjs`, `src/app/a.js/route.ts`
- Create: `playwright.config.ts`, `e2e/global-setup.ts`, `e2e/site-server.mjs`, `e2e/agent.spec.ts`
- Modify: `package.json` scripts, `eslint.config.mjs`

**Interfaces:**
- Consumes: Task 12 modules; `SNIPPET_JS` from generated `@/generated/snippet-bundle`; `env()`; `createDb`, `runMigrations`, `ensurePartitions`, `teams`, `createSite` for e2e setup.
- Produces: `collectStaticSignals(w: Window): Promise<StaticSignals>`, `collectFingerprint(w: Window): Record<string, unknown>`, `startCollecting(w: Window, session: Session, behaviour: Behaviour): void`, `createSender(endpoint: string): (body: string) => void`; `GET /a.js`; `npm run test:e2e`; `e2e/.state.json` `{ siteId, publicKey }`.

- [ ] **Step 1: Write the end-to-end test first**

`playwright.config.ts`:

```ts
// playwright.config.ts
import { defineConfig } from "@playwright/test";

process.loadEnvFile(".env.test");

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  workers: 1,
  globalSetup: "./e2e/global-setup.ts",
  use: { browserName: "chromium" },
  webServer: [
    {
      command: "npm run snippet:build && npx next dev -p 3100",
      url: "http://localhost:3100/api/health",
      timeout: 180_000,
      reuseExistingServer: false,
      env: {
        DATABASE_URL: process.env.E2E_DATABASE_URL!,
        APP_URL: "http://localhost:3100",
        AUTH_SECRET: "e2e-secret-e2e-secret-e2e-secret-e2e",
        DATA_DIR: "./data-e2e",
      },
    },
    { command: "node e2e/site-server.mjs", url: "http://localhost:4100/", reuseExistingServer: false },
  ],
});
```

`e2e/global-setup.ts`:

```ts
// e2e/global-setup.ts
import { writeFileSync } from "node:fs";
import { createDb } from "../src/db";
import { runMigrations } from "../src/db/migrate";
import { ensurePartitions } from "../src/db/partitions";
import { teams } from "../src/db/schema";
import { createSite } from "../src/lib/sites/repo";

export default async function globalSetup() {
  const { db, pool } = createDb(process.env.E2E_DATABASE_URL!);
  await runMigrations(pool);
  await ensurePartitions(db, new Date());
  await pool.query("TRUNCATE teams, salts CASCADE");
  const [team] = await db.insert(teams).values({ name: "E2E" }).returning();
  const { site, publicKey } = await createSite(db, {
    teamId: team.id,
    domain: "localhost",
    robotsTxt: "",
    robotsFetchedAt: new Date(),
    llmsPaths: [],
  });
  writeFileSync("e2e/.state.json", JSON.stringify({ siteId: site.id, publicKey }));
  await pool.end();
}
```

`e2e/site-server.mjs`:

```js
// e2e/site-server.mjs
// A stand-in customer site on another origin. The tag is included twice on
// purpose: a double paste must still record one session.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

createServer((_req, res) => {
  let key = "pk_missing";
  try {
    key = JSON.parse(readFileSync("e2e/.state.json", "utf8")).publicKey;
  } catch {}
  const tag = `<script async src="http://localhost:3100/a.js" data-site="${key}"></script>`;
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(
    `<!doctype html><html><head><title>Radar test shop</title></head><body style="height:4000px">` +
      `<h1>Test shop</h1><a id="pricing" href="#pricing-section">Pricing</a><p>Opening hours are 9 to 5.</p>` +
      `${tag}${tag}</body></html>`,
  );
}).listen(4100);
```

`e2e/agent.spec.ts`:

```ts
// e2e/agent.spec.ts
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";

let pool: Pool;
test.beforeAll(() => {
  pool = new Pool({ connectionString: process.env.E2E_DATABASE_URL });
});
test.afterAll(() => pool.end());

const state = () => JSON.parse(readFileSync("e2e/.state.json", "utf8")) as { siteId: string; publicKey: string };

test("a headless browser is stored as one likely browser agent session", async ({ page }) => {
  const { siteId } = state();
  await page.goto("http://localhost:4100/");
  await page.waitForFunction(() => (window as unknown as { __platinumRadar?: boolean }).__platinumRadar === true);
  await page.waitForTimeout(1000);
  await page.mouse.wheel(0, 1500);
  await page.waitForTimeout(400);
  await page.mouse.wheel(0, 1500);
  await page.waitForTimeout(400);
  await page.click("#pricing");
  await page.goto("about:blank");

  await expect
    .poll(async () => (await pool.query("SELECT DISTINCT type FROM agent_events WHERE site_id = $1", [siteId])).rows.map((r) => r.type), { timeout: 15_000 })
    .toEqual(expect.arrayContaining(["pageview", "scroll", "click", "leave"]));

  const labels = await pool.query("SELECT DISTINCT category, verification FROM agent_events WHERE site_id = $1", [siteId]);
  expect(labels.rows).toEqual([{ category: "browser_agent", verification: "likely" }]);

  const pageviews = await pool.query("SELECT count(*)::int AS n FROM agent_events WHERE site_id = $1 AND type = 'pageview'", [siteId]);
  expect(pageviews.rows[0].n).toBe(1);

  const first = await pool.query("SELECT raw FROM agent_events WHERE site_id = $1 AND raw ? 'fingerprint'", [siteId]);
  expect(first.rows.length).toBe(1);
});
```

```bash
npm pkg set scripts.snippet:build="node scripts/build-snippet.mjs"
npm pkg set scripts.predev="npm run snippet:build"
npm pkg set scripts.prebuild="npm run snippet:build"
npm pkg set scripts.pretypecheck="npm run snippet:build"
npm pkg set scripts.postinstall="node scripts/build-snippet.mjs"
npm pkg set scripts.test:e2e="playwright test"
npx playwright install chromium
```

Run: `npm run test:e2e` — Expected: FAIL (the snippet build script does not exist yet).

- [ ] **Step 2: Implement the browser pieces**

`snippet/src/signals.ts`:

```ts
// snippet/src/signals.ts
import type { StaticSignals } from "./types";

const AUTOMATION_KEY = /^(cdc_|\$cdc_|__playwright|__pw|__puppeteer|puppeteer|_selenium|callSelenium|__webdriver|__driver|__selenium|__fxdriver|domAutomation|__nightmare|_phantom|callPhantom)/i;
const DEFAULT_SIZES = ["800x600", "1280x720", "1920x1080"];

function webglInfo(w: Window): { vendor: string; renderer: string } | null {
  try {
    const gl = w.document.createElement("canvas").getContext("webgl");
    const ext = gl?.getExtension("WEBGL_debug_renderer_info");
    if (!gl || !ext) return null;
    return { vendor: String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL)), renderer: String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) };
  } catch {
    return null;
  }
}

export async function collectStaticSignals(w: Window): Promise<StaticSignals> {
  const n = w.navigator;
  const ua = n.userAgent;
  const globals = [...Object.getOwnPropertyNames(w), ...Object.keys(w.document)].filter((k) => AUTOMATION_KEY.test(k)).slice(0, 10);
  const renderer = webglInfo(w)?.renderer ?? "";
  let notificationQuirk = false;
  try {
    if (w.Notification?.permission === "denied" && n.permissions) {
      notificationQuirk = (await n.permissions.query({ name: "notifications" as PermissionName })).state === "prompt";
    }
  } catch {}
  return {
    webdriver: n.webdriver === true,
    uaHeadless: /HeadlessChrome|PhantomJS/.test(ua),
    automationGlobals: globals,
    softwareRenderer: /swiftshader|llvmpipe|software/i.test(renderer) ? renderer : null,
    languagesEmpty: !n.languages || n.languages.length === 0,
    pluginsEmptyDesktop: /Chrome\//.test(ua) && !/Mobile|Android/.test(ua) && n.plugins.length === 0,
    automationWindow: w.outerHeight > 0 && w.outerHeight === w.innerHeight && DEFAULT_SIZES.includes(`${w.innerWidth}x${w.innerHeight}`),
    notificationQuirk,
  };
}

function canvasHash(w: Window): string | null {
  try {
    const c = w.document.createElement("canvas");
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    ctx.textBaseline = "top";
    ctx.font = "14px Arial";
    ctx.fillText("Platinum Radar 🛰", 2, 2);
    let h = 0x811c9dc5;
    for (const ch of c.toDataURL()) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193);
    return (h >>> 0).toString(16);
  } catch {
    return null;
  }
}

export function collectFingerprint(w: Window): Record<string, unknown> {
  const n = w.navigator as Navigator & { deviceMemory?: number };
  return {
    screen: [w.screen.width, w.screen.height],
    viewport: [w.innerWidth, w.innerHeight],
    outer: [w.outerWidth, w.outerHeight],
    dpr: w.devicePixelRatio,
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    languages: [...(n.languages ?? [])],
    platform: n.platform,
    cores: n.hardwareConcurrency,
    memory: n.deviceMemory ?? null,
    webgl: webglInfo(w),
    plugins: Array.from(n.plugins ?? [], (p) => p.name).slice(0, 20),
    canvas: canvasHash(w),
  };
}
```

`snippet/src/transport.ts`:

```ts
// snippet/src/transport.ts
// text/plain keeps the request "simple", so browsers skip the CORS preflight.
export function createSender(endpoint: string): (body: string) => void {
  return (body) => {
    try {
      if (navigator.sendBeacon?.(endpoint, new Blob([body], { type: "text/plain" }))) return;
      void fetch(endpoint, { method: "POST", body, keepalive: true, headers: { "content-type": "text/plain" } }).catch(() => {});
    } catch {}
  };
}
```

`snippet/src/collect.ts`:

```ts
// snippet/src/collect.ts
// Form fields: only name or id is read, never the value.
import type { Behaviour } from "./behaviour";
import type { Session } from "./session";
import type { EventType } from "./types";

function selector(el: Element): string {
  const parts: string[] = [];
  let cur: Element | null = el;
  while (cur && parts.length < 3 && cur.tagName !== "BODY") {
    let part = cur.tagName.toLowerCase();
    if (cur.id) {
      parts.unshift(`${part}#${cur.id}`);
      break;
    }
    const cls = (cur.getAttribute("class") ?? "").trim().split(/\s+/)[0];
    if (cls) part += `.${cls}`;
    parts.unshift(part);
    cur = cur.parentElement;
  }
  return parts.join(">").slice(0, 120);
}

export function startCollecting(w: Window, session: Session, behaviour: Behaviour): void {
  const d = w.document;
  const start = Date.now();
  const path = () => w.location.pathname + w.location.search;
  const push = (type: EventType, data: Record<string, unknown> = {}) => session.push({ type, t: Date.now(), path: path(), data });
  const update = () => session.updateBehaviour(behaviour.score(), { ...behaviour.signals() });

  push("pageview", { title: d.title.slice(0, 200), referrer: d.referrer.slice(0, 500) });

  const milestones: number[] = [];
  const timeline: [number, number][] = [];
  let lastSample = 0;
  w.addEventListener(
    "scroll",
    (e) => {
      const y = Math.round(w.scrollY);
      const t = Date.now();
      behaviour.scroll(y, e.isTrusted);
      if (t - lastSample >= 250 && timeline.length < 400) {
        timeline.push([t - start, y]);
        lastSample = t;
      }
      const max = d.documentElement.scrollHeight - w.innerHeight;
      const pct = max <= 0 ? 100 : Math.round((y / max) * 100);
      for (const m of [25, 50, 75, 100]) {
        if (pct >= m && !milestones.includes(m)) {
          milestones.push(m);
          push("scroll", { depth: m });
        }
      }
      update();
    },
    { passive: true },
  );

  let points = 0;
  let distance = 0;
  let firstX = 0;
  let firstY = 0;
  let lastX: number | null = null;
  let lastY = 0;
  w.addEventListener(
    "pointermove",
    (e) => {
      behaviour.move(Date.now());
      if (lastX === null) {
        firstX = e.clientX;
        firstY = e.clientY;
      } else distance += Math.hypot(e.clientX - lastX, e.clientY - lastY);
      lastX = e.clientX;
      lastY = e.clientY;
      points++;
    },
    { passive: true },
  );

  d.addEventListener(
    "click",
    (e) => {
      const el = e.target instanceof Element ? e.target : null;
      if (!el) return;
      const r = el.getBoundingClientRect();
      behaviour.click({ t: Date.now(), x: e.clientX, y: e.clientY, rect: { left: r.left, top: r.top, width: r.width, height: r.height }, trusted: e.isTrusted });
      push("click", {
        tag: el.tagName.toLowerCase(),
        text: (el.textContent ?? "").trim().slice(0, 40),
        href: el.closest("a")?.href ?? null,
        selector: selector(el),
        x: Math.round(e.clientX),
        y: Math.round(e.clientY),
      });
      update();
    },
    true,
  );

  const gaps: number[] = [];
  let lastKeyAt = 0;
  d.addEventListener(
    "keydown",
    (e) => {
      const t = Date.now();
      behaviour.key(t, e.isTrusted);
      if (lastKeyAt && gaps.length < 200) gaps.push(t - lastKeyAt);
      lastKeyAt = t;
      update();
    },
    true,
  );

  d.addEventListener(
    "focusin",
    (e) => {
      const el = e.target;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
        push("form", { action: "focus", field: el.name || el.id || el.type });
      }
    },
    true,
  );
  d.addEventListener(
    "submit",
    (e) => {
      const f = e.target as HTMLFormElement;
      push("form", { action: "submit", form: f.id || f.getAttribute("action") || null });
    },
    true,
  );

  d.addEventListener("copy", () => push("copy", { text: String(w.getSelection() ?? "").slice(0, 500) }), true);
  let selectTimer: number | undefined;
  d.addEventListener("selectionchange", () => {
    w.clearTimeout(selectTimer);
    selectTimer = w.setTimeout(() => {
      const text = String(w.getSelection() ?? "").trim();
      if (text.length >= 3) push("select", { text: text.slice(0, 500) });
    }, 500);
  });

  let visibleMs = 0;
  let visibleSince = d.visibilityState === "visible" ? start : 0;
  d.addEventListener("visibilitychange", () => {
    const t = Date.now();
    if (d.visibilityState === "visible") visibleSince = t;
    else if (visibleSince) {
      visibleMs += t - visibleSince;
      visibleSince = 0;
    }
    push("visibility", { state: d.visibilityState });
    session.flush();
  });
  w.addEventListener("focus", () => push("focus", { focused: true }));
  w.addEventListener("blur", () => push("focus", { focused: false }));

  w.addEventListener("pagehide", () => {
    const t = Date.now();
    if (visibleSince) visibleMs += t - visibleSince;
    const straight = lastX === null || distance === 0 ? null : Math.round((Math.hypot(lastX - firstX, lastY - firstY) / distance) * 100) / 100;
    push("pointer", { points, distance: Math.round(distance), straightness: straight });
    push("keys", { gaps });
    push("leave", { timeOnPageMs: t - start, visibleMs, scrollTimeline: timeline });
    session.end();
  });

  w.setInterval(() => session.flush(), 5000);
}
```

`snippet/src/index.ts`:

```ts
// snippet/src/index.ts
// "__RADAR_CONFIG__" is replaced by GET /a.js with the server's settings.
import { detectAiSource } from "./ai-source";
import { createBehaviour } from "./behaviour";
import { startCollecting } from "./collect";
import { agentHint, scoreStatic } from "./score";
import { createSession } from "./session";
import { collectFingerprint, collectStaticSignals } from "./signals";
import { createSender } from "./transport";
import type { Config } from "./types";

(() => {
  try {
    const w = window as Window & { __platinumRadar?: boolean };
    if (w.__platinumRadar) return;
    w.__platinumRadar = true;
    const key = (document.currentScript as HTMLScriptElement | null)?.dataset.site;
    if (!key) return;
    const config = JSON.parse("__RADAR_CONFIG__") as Config;

    collectStaticSignals(w)
      .then((signals) => {
        try {
          const behaviour = createBehaviour();
          const session = createSession({
            config,
            key,
            staticScore: scoreStatic(signals),
            agentHint: agentHint(signals, navigator.userAgent),
            fingerprint: () => collectFingerprint(w),
            signals: { ...signals },
            aiSource: detectAiSource(document.referrer, location.href),
            landingPath: location.pathname,
            send: createSender(config.endpoint),
            setTimer: (fn, ms) => {
              setTimeout(fn, ms);
            },
          });
          startCollecting(w, session, behaviour);
        } catch {}
      })
      .catch(() => {});
  } catch {}
})();
```

- [ ] **Step 3: Build script and route**

`scripts/build-snippet.mjs`:

```js
// scripts/build-snippet.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";

const GZIP_BUDGET = 4096;

const result = await build({
  entryPoints: ["snippet/src/index.ts"],
  bundle: true,
  minify: true,
  format: "iife",
  target: ["es2019"],
  legalComments: "none",
  write: false,
});
const code = result.outputFiles[0].text;
if (!code.includes('"__RADAR_CONFIG__"')) throw new Error("snippet: config placeholder missing from the bundle");

const gz = gzipSync(code).length;
console.log(`snippet: ${code.length} bytes, ${gz} bytes gzipped (budget ${GZIP_BUDGET})`);
if (gz > GZIP_BUDGET) {
  console.error("snippet: over the 4 KB gzip budget");
  process.exit(1);
}

mkdirSync("src/generated", { recursive: true });
writeFileSync(
  "src/generated/snippet-bundle.ts",
  `// src/generated/snippet-bundle.ts\n// Generated by scripts/build-snippet.mjs. Do not edit.\nexport const SNIPPET_JS = ${JSON.stringify(code)};\n`,
);
```

`src/app/a.js/route.ts`:

```ts
// src/app/a.js/route.ts
import { SNIPPET_JS } from "@/generated/snippet-bundle";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

export function GET() {
  const e = env();
  const config = {
    endpoint: new URL("/api/collect", e.APP_URL).toString(),
    threshold: e.DETECTION_THRESHOLD,
    aiReferrals: e.AI_REFERRALS === "on",
  };
  const body = SNIPPET_JS.replace('"__RADAR_CONFIG__"', JSON.stringify(JSON.stringify(config)));
  return new Response(body, {
    headers: {
      "content-type": "application/javascript; charset=utf-8",
      "cache-control": "public, max-age=3600",
      "access-control-allow-origin": "*",
    },
  });
}
```

In `eslint.config.mjs`, add `"src/generated/**"` to the existing `globalIgnores([...])` list.

- [ ] **Step 4: Build and check the budget**

Run: `npm run snippet:build`
Expected: `snippet: N bytes, M bytes gzipped (budget 4096)` with M ≤ 4096. If over budget, shorten code in `collect.ts` and `signals.ts` (for example merge the focus and blur listeners, drop the canvas text emoji) until it fits; do not raise the budget.

- [ ] **Step 5: Run the end-to-end test**

Run: `npm run test:e2e`
Expected: 1 passed.

- [ ] **Step 6: Run everything**

Run: `npm test && npm run test:db && npm run typecheck && npm run lint`
Expected: all pass.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat(snippet): browser collection, 4 KB bundle served at /a.js, e2e test"
```

---

### Task 14: Owner login

**Files:**
- Create: `src/lib/auth/constants.ts`, `src/lib/auth/password.ts`, `src/lib/auth/session.ts`, `src/lib/auth/users.ts`, `src/lib/auth/current.ts`, `src/lib/auth/actions.ts`
- Create: `src/components/AuthForm.tsx`, `src/app/setup/page.tsx`, `src/app/login/page.tsx`, `src/proxy.ts`
- Modify: `src/app/layout.tsx`, `src/app/page.tsx`, `src/app/globals.css`
- Test: `src/lib/auth/session.test.ts`, `src/lib/auth/password.test.ts`, `src/lib/auth/users.dbtest.ts`

**Interfaces:**
- Consumes: `env()`, `db()`, `teams`, `users`.
- Produces: `SESSION_COOKIE = "radar_session"`, `SESSION_DAYS = 30`; `hashPassword(p: string): Promise<string>`, `verifyPassword(hash: string, p: string): Promise<boolean>`; `signSession(userId: string, now: Date, secret: string): string`, `readSession(token: string | undefined, now: Date, secret: string): { userId: string } | null`; `class OwnerExistsError`, `countUsers(db): Promise<number>`, `createOwner(db, { email, passwordHash }): Promise<{ userId: string; teamId: string }>`, `findUserByEmail(db, email)`, `findUserById(db, id): Promise<CurrentUser | null>`, `type CurrentUser = { id: string; email: string; teamId: string }`; `getCurrentUser(): Promise<CurrentUser | null>`, `requireUser(): Promise<CurrentUser>`, `startSession(userId: string): Promise<void>`; server actions `setupOwnerAction`, `loginAction`, `logoutAction`, `type AuthState = { error: string | null }`.

- [ ] **Step 1: Write the failing tests**

`src/lib/auth/session.test.ts`:

```ts
// src/lib/auth/session.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readSession, signSession } from "./session";

const SECRET = "s".repeat(32);
const NOW = new Date("2026-12-02T15:00:00Z");

test("a signed session reads back", () => {
  assert.deepEqual(readSession(signSession("user-1", NOW, SECRET), NOW, SECRET), { userId: "user-1" });
});

test("tampered, wrong-secret, expired, and garbage tokens are rejected", () => {
  const token = signSession("user-1", NOW, SECRET);
  const [payload, sig] = token.split(".");
  const forged = Buffer.from(JSON.stringify({ uid: "admin", exp: NOW.getTime() + 1e9 })).toString("base64url");
  assert.equal(readSession(`${forged}.${sig}`, NOW, SECRET), null);
  assert.equal(readSession(token, NOW, "t".repeat(32)), null);
  assert.equal(readSession(token, new Date(NOW.getTime() + 31 * 86_400_000), SECRET), null);
  assert.equal(readSession(`${payload}`, NOW, SECRET), null);
  assert.equal(readSession("garbage.garbage", NOW, SECRET), null);
  assert.equal(readSession(undefined, NOW, SECRET), null);
});
```

`src/lib/auth/password.test.ts`:

```ts
// src/lib/auth/password.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { hashPassword, verifyPassword } from "./password";

test("argon2id hashes verify only with the right password", async () => {
  const hash = await hashPassword("correct horse battery");
  assert.match(hash, /^\$argon2id\$/);
  assert.equal(await verifyPassword(hash, "correct horse battery"), true);
  assert.equal(await verifyPassword(hash, "wrong horse battery"), false);
  assert.equal(await verifyPassword("not-a-hash", "x"), false);
});
```

`src/lib/auth/users.dbtest.ts`:

```ts
// src/lib/auth/users.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { freshTestDb } from "@/test/db";
import { countUsers, createOwner, findUserByEmail, findUserById, OwnerExistsError } from "./users";

let db: Db;
let pool: Pool;
before(async () => ({ db, pool } = await freshTestDb()));
after(() => pool.end());

test("the first owner is created with a team; a second owner is refused", async () => {
  assert.equal(await countUsers(db), 0);
  const { userId, teamId } = await createOwner(db, { email: "owner@example.com", passwordHash: "h" });
  assert.equal(await countUsers(db), 1);
  assert.deepEqual(await findUserById(db, userId), { id: userId, email: "owner@example.com", teamId });
  assert.equal((await findUserByEmail(db, "owner@example.com"))?.id, userId);
  await assert.rejects(createOwner(db, { email: "second@example.com", passwordHash: "h" }), OwnerExistsError);
});
```

Run: `npm test` — Expected: FAIL, modules missing.

- [ ] **Step 2: Implement the auth library**

`src/lib/auth/constants.ts`:

```ts
// src/lib/auth/constants.ts
export const SESSION_COOKIE = "radar_session";
export const SESSION_DAYS = 30;
```

`src/lib/auth/password.ts`:

```ts
// src/lib/auth/password.ts
import { hash, verify } from "@node-rs/argon2";

// @node-rs/argon2 defaults to argon2id.
export function hashPassword(password: string): Promise<string> {
  return hash(password);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}
```

`src/lib/auth/session.ts`:

```ts
// src/lib/auth/session.ts
import { createHmac, timingSafeEqual } from "node:crypto";
import { SESSION_DAYS } from "./constants";

const mac = (payload: string, secret: string) => createHmac("sha256", secret).update(payload).digest("base64url");

export function signSession(userId: string, now: Date, secret: string): string {
  const payload = Buffer.from(JSON.stringify({ uid: userId, exp: now.getTime() + SESSION_DAYS * 86_400_000 })).toString("base64url");
  return `${payload}.${mac(payload, secret)}`;
}

export function readSession(token: string | undefined, now: Date, secret: string): { userId: string } | null {
  if (!token) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = mac(payload, secret);
  if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const { uid, exp } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (typeof uid !== "string" || typeof exp !== "number" || exp < now.getTime()) return null;
    return { userId: uid };
  } catch {
    return null;
  }
}
```

`src/lib/auth/users.ts`:

```ts
// src/lib/auth/users.ts
import { count, eq, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { teams, users } from "@/db/schema";

export type CurrentUser = { id: string; email: string; teamId: string };

export class OwnerExistsError extends Error {
  constructor() {
    super("This install already has an owner");
  }
}

export async function countUsers(db: Db): Promise<number> {
  const [row] = await db.select({ n: count() }).from(users);
  return row.n;
}

// The table lock makes two simultaneous setup submissions create one owner.
export async function createOwner(db: Db, input: { email: string; passwordHash: string }): Promise<{ userId: string; teamId: string }> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`LOCK TABLE users IN EXCLUSIVE MODE`);
    const [existing] = await tx.select({ n: count() }).from(users);
    if (existing.n > 0) throw new OwnerExistsError();
    const [team] = await tx.insert(teams).values({ name: "My team" }).returning();
    const [user] = await tx.insert(users).values({ teamId: team.id, email: input.email, passwordHash: input.passwordHash }).returning();
    return { userId: user.id, teamId: team.id };
  });
}

export async function findUserByEmail(db: Db, email: string) {
  const [row] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  return row ?? null;
}

export async function findUserById(db: Db, id: string): Promise<CurrentUser | null> {
  const [row] = await db.select({ id: users.id, email: users.email, teamId: users.teamId }).from(users).where(eq(users.id, id)).limit(1);
  return row ?? null;
}
```

`src/lib/auth/current.ts`:

```ts
// src/lib/auth/current.ts
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { env } from "@/lib/env";
import { SESSION_COOKIE, SESSION_DAYS } from "./constants";
import { readSession, signSession } from "./session";
import { findUserById, type CurrentUser } from "./users";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getCurrentUser(): Promise<CurrentUser | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = readSession(token, new Date(), env().AUTH_SECRET);
  if (!session || !UUID.test(session.userId)) return null;
  return findUserById(db(), session.userId);
}

export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

export async function startSession(userId: string): Promise<void> {
  const e = env();
  (await cookies()).set(SESSION_COOKIE, signSession(userId, new Date(), e.AUTH_SECRET), {
    httpOnly: true,
    sameSite: "lax",
    secure: e.APP_URL.startsWith("https://"),
    path: "/",
    maxAge: SESSION_DAYS * 86_400,
  });
}
```

`src/lib/auth/actions.ts`:

```ts
// src/lib/auth/actions.ts
"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/db";
import { SESSION_COOKIE } from "./constants";
import { startSession } from "./current";
import { hashPassword, verifyPassword } from "./password";
import { createOwner, findUserByEmail, OwnerExistsError } from "./users";

export type AuthState = { error: string | null };

const credentials = z.object({
  email: z.email().transform((s) => s.trim().toLowerCase()),
  password: z.string().min(10).max(200),
});

export async function setupOwnerAction(_prev: AuthState, form: FormData): Promise<AuthState> {
  const parsed = credentials.safeParse({ email: form.get("email"), password: form.get("password") });
  if (!parsed.success) return { error: "Enter a valid email and a password of at least 10 characters." };
  try {
    const { userId } = await createOwner(db(), { email: parsed.data.email, passwordHash: await hashPassword(parsed.data.password) });
    await startSession(userId);
  } catch (err) {
    if (err instanceof OwnerExistsError) return { error: "This install already has an owner. Log in instead." };
    throw err;
  }
  redirect("/sites");
}

export async function loginAction(_prev: AuthState, form: FormData): Promise<AuthState> {
  const parsed = credentials.safeParse({ email: form.get("email"), password: form.get("password") });
  if (!parsed.success) return { error: "Wrong email or password." };
  const user = await findUserByEmail(db(), parsed.data.email);
  if (!user || !(await verifyPassword(user.passwordHash, parsed.data.password))) return { error: "Wrong email or password." };
  await startSession(user.id);
  redirect("/sites");
}

export async function logoutAction(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}
```

- [ ] **Step 3: Pages and proxy**

Replace `src/app/globals.css` with:

```css
/* src/app/globals.css */
@import "tailwindcss";
```

Replace `src/app/layout.tsx` with:

```tsx
// src/app/layout.tsx
import type { Metadata } from "next";
import "./globals.css";

// Every page reads the database or cookies at request time.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Platinum Radar",
  description: "See which AI agents visit your website.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">{children}</body>
    </html>
  );
}
```

Replace `src/app/page.tsx` with:

```tsx
// src/app/page.tsx
import { redirect } from "next/navigation";
import { db } from "@/db";
import { getCurrentUser } from "@/lib/auth/current";
import { countUsers } from "@/lib/auth/users";

export default async function Home() {
  if ((await countUsers(db())) === 0) redirect("/setup");
  redirect((await getCurrentUser()) ? "/sites" : "/login");
}
```

`src/components/AuthForm.tsx`:

```tsx
// src/components/AuthForm.tsx
"use client";

import { useActionState } from "react";
import type { AuthState } from "@/lib/auth/actions";

type Props = {
  action: (state: AuthState, form: FormData) => Promise<AuthState>;
  title: string;
  intro: string;
  submitLabel: string;
};

export function AuthForm({ action, title, intro, submitLabel }: Props) {
  const [state, formAction, pending] = useActionState(action, { error: null });
  return (
    <main className="mx-auto mt-24 max-w-sm rounded-xl bg-white p-8 shadow">
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="mt-2 text-sm text-slate-600">{intro}</p>
      <form action={formAction} className="mt-6 space-y-4">
        <label className="block text-sm">
          Email
          <input name="email" type="email" required autoComplete="email" className="mt-1 w-full rounded border px-3 py-2" />
        </label>
        <label className="block text-sm">
          Password
          <input name="password" type="password" required minLength={10} autoComplete="current-password" className="mt-1 w-full rounded border px-3 py-2" />
        </label>
        {state.error && (
          <p role="alert" className="text-sm text-red-600">
            {state.error}
          </p>
        )}
        <button disabled={pending} className="w-full rounded bg-slate-900 py-2 text-white disabled:opacity-50">
          {submitLabel}
        </button>
      </form>
    </main>
  );
}
```

`src/app/setup/page.tsx`:

```tsx
// src/app/setup/page.tsx
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/AuthForm";
import { db } from "@/db";
import { setupOwnerAction } from "@/lib/auth/actions";
import { countUsers } from "@/lib/auth/users";

export default async function SetupPage() {
  if ((await countUsers(db())) > 0) redirect("/login");
  return <AuthForm action={setupOwnerAction} title="Set up Platinum Radar" intro="Create the owner account for this install." submitLabel="Create owner" />;
}
```

`src/app/login/page.tsx`:

```tsx
// src/app/login/page.tsx
import { AuthForm } from "@/components/AuthForm";
import { loginAction } from "@/lib/auth/actions";

export default function LoginPage() {
  return <AuthForm action={loginAction} title="Log in" intro="Platinum Radar" submitLabel="Log in" />;
}
```

`src/proxy.ts`:

```ts
// src/proxy.ts
// Optimistic check only; pages call requireUser() for the real one.
import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE } from "@/lib/auth/constants";

export function proxy(req: NextRequest) {
  if (!req.cookies.has(SESSION_COOKIE)) return NextResponse.redirect(new URL("/login", req.url));
  return NextResponse.next();
}

export const config = { matcher: ["/sites/:path*"] };
```

- [ ] **Step 4: Run tests**

Run: `npm test && npm run test:db && npm run typecheck`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(auth): owner setup, login, signed session cookie"
```

---

### Task 15: Sites UI: add a site, install snippet, recent events

**Files:**
- Create: `src/lib/sites/snippet-tag.ts`, `src/lib/sites/queries.ts`, `src/app/sites/actions.ts`
- Create: `src/app/sites/layout.tsx`, `src/app/sites/page.tsx`, `src/app/sites/new/page.tsx`, `src/app/sites/new/NewSiteForm.tsx`, `src/app/sites/[id]/page.tsx`
- Create: `e2e/ui.spec.ts`
- Test: `src/lib/sites/snippet-tag.test.ts`, `src/lib/sites/queries.dbtest.ts`

**Interfaces:**
- Consumes: `requireUser`, `logoutAction` (Task 14); `normalizeDomain`, `fetchSiteFiles`, `createSite`, `SiteExistsError`, `getSite`, `listSites` (Task 10); `agentEvents`, `aiReferrals`; `env()`.
- Produces: `snippetTag(appUrl: string, publicKey: string): string`; `recentEvents(db, siteId, limit?: number)`, `referralTotals(db, siteId, sinceDay: string): Promise<{ source: string; visits: number }[]>`, `eventCountsSince(db, teamId, since: Date): Promise<Map<string, number>>`; `createSiteAction`, `type CreateSiteState`.

- [ ] **Step 1: Write the failing tests**

`src/lib/sites/snippet-tag.test.ts`:

```ts
// src/lib/sites/snippet-tag.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { snippetTag } from "./snippet-tag";

test("builds the one-line install tag", () => {
  assert.equal(
    snippetTag("https://radar.example.com", "pk_abc"),
    '<script async src="https://radar.example.com/a.js" data-site="pk_abc"></script>',
  );
  assert.equal(snippetTag("https://radar.example.com/", "pk_abc"), snippetTag("https://radar.example.com", "pk_abc"));
});
```

`src/lib/sites/queries.dbtest.ts`:

```ts
// src/lib/sites/queries.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { agentEvents } from "@/db/events";
import { aiReferrals } from "@/db/schema";
import { freshTestDb, seedSite } from "@/test/db";
import { eventCountsSince, recentEvents, referralTotals } from "./queries";

let db: Db;
let pool: Pool;
before(async () => ({ db, pool } = await freshTestDb()));
after(() => pool.end());

const event = (teamId: string, siteId: string, minutesAgo: number, path: string) => ({
  teamId,
  siteId,
  ts: new Date(Date.now() - minutesAgo * 60_000),
  source: "worker" as const,
  visitId: "v",
  agent: "GPTBot",
  category: "training_crawler" as const,
  verification: "verified" as const,
  type: "request",
  path,
});

test("recent events are newest first, limited, and scoped to the site", async () => {
  const a = await seedSite(db, "a.example");
  const b = await seedSite(db, "b.example");
  await db.insert(agentEvents).values([event(a.team.id, a.site.id, 5, "/old"), event(a.team.id, a.site.id, 1, "/new"), event(b.team.id, b.site.id, 1, "/other")]);
  const rows = await recentEvents(db, a.site.id, 1);
  assert.deepEqual(rows.map((r) => r.path), ["/new"]);
  const counts = await eventCountsSince(db, a.team.id, new Date(Date.now() - 3_600_000));
  assert.equal(counts.get(a.site.id), 2);
  assert.equal(counts.get(b.site.id), undefined);
});

test("referral totals add up per source since a day", async () => {
  const { team, site } = await seedSite(db, "ref.example");
  await db.insert(aiReferrals).values([
    { teamId: team.id, siteId: site.id, day: "2026-12-01", source: "chatgpt", landingPath: "/", count: 3 },
    { teamId: team.id, siteId: site.id, day: "2026-12-02", source: "chatgpt", landingPath: "/menu", count: 2 },
    { teamId: team.id, siteId: site.id, day: "2026-12-02", source: "claude", landingPath: "/", count: 1 },
    { teamId: team.id, siteId: site.id, day: "2026-11-01", source: "claude", landingPath: "/", count: 9 },
  ]);
  assert.deepEqual(await referralTotals(db, site.id, "2026-11-26"), [
    { source: "chatgpt", visits: 5 },
    { source: "claude", visits: 1 },
  ]);
});
```

Run: `npm test` — Expected: FAIL, module missing.

- [ ] **Step 2: Implement library pieces**

`src/lib/sites/snippet-tag.ts`:

```ts
// src/lib/sites/snippet-tag.ts
export function snippetTag(appUrl: string, publicKey: string): string {
  return `<script async src="${new URL("/a.js", appUrl).toString()}" data-site="${publicKey}"></script>`;
}
```

`src/lib/sites/queries.ts`:

```ts
// src/lib/sites/queries.ts
import { and, desc, eq, gte, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { agentEvents } from "@/db/events";
import { aiReferrals } from "@/db/schema";

export async function recentEvents(db: Db, siteId: string, limit = 100) {
  return db
    .select({
      ts: agentEvents.ts,
      agent: agentEvents.agent,
      category: agentEvents.category,
      verification: agentEvents.verification,
      type: agentEvents.type,
      path: agentEvents.path,
      country: agentEvents.country,
      ip: agentEvents.ip,
    })
    .from(agentEvents)
    .where(eq(agentEvents.siteId, siteId))
    .orderBy(desc(agentEvents.ts))
    .limit(limit);
}

export async function referralTotals(db: Db, siteId: string, sinceDay: string): Promise<{ source: string; visits: number }[]> {
  const visits = sql<number>`sum(${aiReferrals.count})::int`;
  return db
    .select({ source: aiReferrals.source, visits })
    .from(aiReferrals)
    .where(and(eq(aiReferrals.siteId, siteId), gte(aiReferrals.day, sinceDay)))
    .groupBy(aiReferrals.source)
    .orderBy(desc(visits), aiReferrals.source);
}

export async function eventCountsSince(db: Db, teamId: string, since: Date): Promise<Map<string, number>> {
  const rows = await db
    .select({ siteId: agentEvents.siteId, n: sql<number>`count(*)::int` })
    .from(agentEvents)
    .where(and(eq(agentEvents.teamId, teamId), gte(agentEvents.ts, since)))
    .groupBy(agentEvents.siteId);
  return new Map(rows.map((r) => [r.siteId, r.n]));
}
```

`src/app/sites/actions.ts`:

```ts
// src/app/sites/actions.ts
"use server";

import { db } from "@/db";
import { requireUser } from "@/lib/auth/current";
import { env } from "@/lib/env";
import { normalizeDomain } from "@/lib/sites/domain";
import { fetchSiteFiles } from "@/lib/sites/files";
import { createSite, SiteExistsError } from "@/lib/sites/repo";
import { snippetTag } from "@/lib/sites/snippet-tag";

export type CreateSiteState = {
  error: string | null;
  created: { id: string; domain: string; secretKey: string; tag: string } | null;
};

export async function createSiteAction(_prev: CreateSiteState, form: FormData): Promise<CreateSiteState> {
  const user = await requireUser();
  const domain = normalizeDomain(String(form.get("domain") ?? ""));
  if (!domain) return { error: "Enter a domain like example.com.", created: null };
  const files = await fetchSiteFiles(domain);
  try {
    const { site, publicKey, secretKey } = await createSite(db(), { teamId: user.teamId, domain, ...files });
    return { error: null, created: { id: site.id, domain, secretKey, tag: snippetTag(env().APP_URL, publicKey) } };
  } catch (err) {
    if (err instanceof SiteExistsError) return { error: `${domain} is already added.`, created: null };
    throw err;
  }
}
```

- [ ] **Step 3: Pages**

`src/app/sites/layout.tsx`:

```tsx
// src/app/sites/layout.tsx
import Link from "next/link";
import { logoutAction } from "@/lib/auth/actions";
import { requireUser } from "@/lib/auth/current";

export default async function SitesLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  return (
    <div className="mx-auto max-w-5xl px-6 py-8">
      <header className="mb-8 flex items-center justify-between">
        <Link href="/sites" className="text-lg font-semibold">
          Platinum Radar
        </Link>
        <form action={logoutAction} className="flex items-center gap-3 text-sm text-slate-600">
          <span>{user.email}</span>
          <button className="underline">Log out</button>
        </form>
      </header>
      {children}
    </div>
  );
}
```

`src/app/sites/page.tsx`:

```tsx
// src/app/sites/page.tsx
import Link from "next/link";
import { db } from "@/db";
import { requireUser } from "@/lib/auth/current";
import { eventCountsSince } from "@/lib/sites/queries";
import { listSites } from "@/lib/sites/repo";

export default async function SitesPage() {
  const user = await requireUser();
  const [sites, counts] = await Promise.all([listSites(db(), user.teamId), eventCountsSince(db(), user.teamId, new Date(Date.now() - 86_400_000))]);
  return (
    <main>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Sites</h1>
        <Link href="/sites/new" className="rounded bg-slate-900 px-4 py-2 text-sm text-white">
          Add site
        </Link>
      </div>
      {sites.length === 0 ? (
        <p className="text-slate-600">No sites yet. Add one to get your install snippet.</p>
      ) : (
        <ul className="divide-y rounded-xl bg-white shadow">
          {sites.map((s) => (
            <li key={s.id}>
              <Link href={`/sites/${s.id}`} className="flex justify-between px-5 py-4 hover:bg-slate-50">
                <span className="font-medium">{s.domain}</span>
                <span className="text-sm text-slate-600">{counts.get(s.id) ?? 0} agent events in the last 24 hours</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
```

`src/app/sites/new/page.tsx`:

```tsx
// src/app/sites/new/page.tsx
import { NewSiteForm } from "./NewSiteForm";

export default function NewSitePage() {
  return (
    <main className="max-w-2xl">
      <h1 className="mb-6 text-2xl font-semibold">Add a site</h1>
      <NewSiteForm />
    </main>
  );
}
```

`src/app/sites/new/NewSiteForm.tsx`:

```tsx
// src/app/sites/new/NewSiteForm.tsx
"use client";

import Link from "next/link";
import { useActionState } from "react";
import { createSiteAction, type CreateSiteState } from "../actions";

const initial: CreateSiteState = { error: null, created: null };

export function NewSiteForm() {
  const [state, formAction, pending] = useActionState(createSiteAction, initial);

  if (state.created) {
    const { created } = state;
    return (
      <div className="space-y-6 rounded-xl bg-white p-6 shadow">
        <p>
          <strong>{created.domain}</strong> is added. Paste this tag into every page, just before <code>&lt;/body&gt;</code>:
        </p>
        <pre data-testid="snippet-tag" className="overflow-x-auto rounded bg-slate-900 p-4 text-sm text-slate-100">
          {created.tag}
        </pre>
        <div>
          <p className="text-sm">
            Secret key for the Cloudflare Worker and WordPress plugin. It is shown <strong>only once</strong>, so store it now:
          </p>
          <pre data-testid="secret-key" className="mt-2 overflow-x-auto rounded bg-amber-50 p-4 text-sm">
            {created.secretKey}
          </pre>
        </div>
        <Link href={`/sites/${created.id}`} className="inline-block rounded bg-slate-900 px-4 py-2 text-sm text-white">
          Open site
        </Link>
      </div>
    );
  }

  return (
    <form action={formAction} className="space-y-4 rounded-xl bg-white p-6 shadow">
      <label className="block text-sm">
        Domain
        <input name="domain" required placeholder="example.com" className="mt-1 w-full rounded border px-3 py-2" />
      </label>
      {state.error && (
        <p role="alert" className="text-sm text-red-600">
          {state.error}
        </p>
      )}
      <button disabled={pending} className="rounded bg-slate-900 px-4 py-2 text-sm text-white disabled:opacity-50">
        {pending ? "Checking the site…" : "Add site"}
      </button>
    </form>
  );
}
```

`src/app/sites/[id]/page.tsx`:

```tsx
// src/app/sites/[id]/page.tsx
import { notFound } from "next/navigation";
import { db } from "@/db";
import { requireUser } from "@/lib/auth/current";
import { env } from "@/lib/env";
import { recentEvents, referralTotals } from "@/lib/sites/queries";
import { getSite } from "@/lib/sites/repo";
import { snippetTag } from "@/lib/sites/snippet-tag";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function SitePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const site = await getSite(db(), user.teamId, id);
  if (!site) notFound();

  const since = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  const [events, referrals] = await Promise.all([recentEvents(db(), site.id), referralTotals(db(), site.id, since)]);
  const robots = site.robotsTxt === null ? "could not be read" : site.robotsTxt === "" ? "none (everything allowed)" : "found";

  return (
    <main className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold">{site.domain}</h1>
        <p className="mt-1 text-sm text-slate-600">
          robots.txt: {robots} · llms.txt links: {site.llmsPaths.length}
        </p>
      </div>

      <section className="rounded-xl bg-white p-6 shadow">
        <h2 className="mb-2 font-medium">Install</h2>
        <pre className="overflow-x-auto rounded bg-slate-900 p-4 text-sm text-slate-100">{snippetTag(env().APP_URL, site.publicKey)}</pre>
      </section>

      <section className="rounded-xl bg-white p-6 shadow">
        <h2 className="mb-2 font-medium">Visitors sent by AI answers (last 7 days)</h2>
        {referrals.length === 0 ? (
          <p className="text-sm text-slate-600">None yet.</p>
        ) : (
          <ul className="text-sm">
            {referrals.map((r) => (
              <li key={r.source}>
                {r.source}: {r.visits}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-xl bg-white p-6 shadow">
        <h2 className="mb-4 font-medium">Latest agent events</h2>
        {events.length === 0 ? (
          <p className="text-sm text-slate-600">No agent events yet</p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="text-slate-500">
              <tr>
                <th className="py-2">Time (UTC)</th>
                <th>Agent</th>
                <th>Type</th>
                <th>Label</th>
                <th>Event</th>
                <th>Path</th>
                <th>Country</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {events.map((e, i) => (
                <tr key={i}>
                  <td className="py-2 whitespace-nowrap">{e.ts.toISOString().slice(0, 19).replace("T", " ")}</td>
                  <td>{e.agent}</td>
                  <td>{e.category.replace(/_/g, " ")}</td>
                  <td>{e.verification}</td>
                  <td>{e.type}</td>
                  <td className="max-w-xs truncate">{e.path}</td>
                  <td>{e.country ?? "?"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}
```

- [ ] **Step 4: End-to-end UI test**

`e2e/ui.spec.ts`:

```ts
// e2e/ui.spec.ts
import { expect, test } from "@playwright/test";

test("the owner sets up, adds a site, and sees the install snippet", async ({ page }) => {
  await page.goto("http://localhost:3100/");
  await expect(page).toHaveURL(/\/setup$/);
  await page.getByLabel("Email").fill("owner@example.com");
  await page.getByLabel("Password").fill("correct horse battery");
  await page.getByRole("button", { name: "Create owner" }).click();
  await expect(page).toHaveURL(/\/sites$/);

  await page.getByRole("link", { name: "Add site" }).click();
  await page.getByLabel("Domain").fill("localhost");
  await page.getByRole("button", { name: "Add site" }).click();
  await expect(page.getByTestId("snippet-tag")).toContainText('data-site="pk_');
  await expect(page.getByTestId("secret-key")).toContainText("sk_");

  await page.getByRole("link", { name: "Open site" }).click();
  await expect(page.getByText("No agent events yet")).toBeVisible();
});
```

- [ ] **Step 5: Run everything**

Run: `npm test && npm run test:db && npm run typecheck && npm run lint && npm run test:e2e`
Expected: all pass (2 end-to-end tests).

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat(sites): add a site, show the install snippet and recent agent events"
```

---

### Task 16: Startup, Docker image, compose with Caddy, README

**Files:**
- Create: `src/instrumentation.ts`, `src/lib/startup.ts`
- Create: `docker/Dockerfile`, `docker/docker-compose.yml`, `docker/Caddyfile`, `docker/.env.example`, `.dockerignore`
- Modify: `next.config.ts`, `README.md`, `.gitignore`

**Interfaces:**
- Consumes: `env()`, `db()`, `pool()`, `runMigrations`, `ensurePartitions`, `startAsnLoad`, `refreshIpRanges`, `agentIpRanges`.
- Produces: `startup(): Promise<void>`; a Docker image that serves on port 3000; `docker compose up -d` in `docker/`.

- [ ] **Step 1: Startup hook**

`src/lib/startup.ts`:

```ts
// src/lib/startup.ts
import { count } from "drizzle-orm";
import { db, pool } from "@/db";
import { runMigrations } from "@/db/migrate";
import { ensurePartitions } from "@/db/partitions";
import { agentIpRanges } from "@/db/schema";
import { refreshIpRanges } from "@/lib/agent-detect/ip-lists";
import { startAsnLoad } from "@/lib/agent-detect/runtime";
import { env } from "@/lib/env";

// Daily and weekly refreshes arrive with the scheduler in Plan 4.
export async function startup(): Promise<void> {
  const e = env();
  const database = db();
  await runMigrations(pool());
  await ensurePartitions(database, new Date());
  void startAsnLoad(e.DATA_DIR);
  const [{ n }] = await database.select({ n: count() }).from(agentIpRanges);
  if (n === 0) {
    void refreshIpRanges(database)
      .then((r) => console.log(`IP ranges loaded for ${r.updated.length} agents; failed: ${r.failed.join(", ") || "none"}`))
      .catch((err) => console.error("IP range refresh failed", err));
  }
}
```

`src/instrumentation.ts`:

```ts
// src/instrumentation.ts
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startup } = await import("./lib/startup");
  await startup();
}
```

Replace `next.config.ts` with:

```ts
// next.config.ts
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
};

export default nextConfig;
```

- [ ] **Step 2: Docker files**

`.dockerignore`:

```text
node_modules
.next
.git
.env*
data
data-e2e
e2e/.state.json
test-results
playwright-report
```

`docker/Dockerfile`:

```dockerfile
# docker/Dockerfile
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

FROM node:22-alpine AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:22-alpine AS run
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0 DATA_DIR=/data
RUN addgroup -S radar && adduser -S radar -G radar && mkdir /data && chown radar:radar /data
COPY --from=build --chown=radar:radar /app/.next/standalone ./
COPY --from=build --chown=radar:radar /app/.next/static ./.next/static
COPY --from=build --chown=radar:radar /app/public ./public
COPY --from=build --chown=radar:radar /app/drizzle ./drizzle
USER radar
EXPOSE 3000
CMD ["node", "server.js"]
```

`docker/docker-compose.yml`:

```yaml
# docker/docker-compose.yml
services:
  app:
    build:
      context: ..
      dockerfile: docker/Dockerfile
    image: platinum-radar:local
    restart: unless-stopped
    environment:
      DATABASE_URL: postgres://radar:${POSTGRES_PASSWORD}@db:5432/radar
      APP_URL: ${APP_URL}
      AUTH_SECRET: ${AUTH_SECRET}
      SMTP_URL: ${SMTP_URL:-}
      RESEND_API_KEY: ${RESEND_API_KEY:-}
      RETENTION_DAYS: ${RETENTION_DAYS:-90}
      DETECTION_THRESHOLD: ${DETECTION_THRESHOLD:-70}
      AI_REFERRALS: ${AI_REFERRALS:-on}
    volumes:
      - radar-data:/data
    depends_on:
      db:
        condition: service_healthy
  db:
    image: postgres:17-alpine
    restart: unless-stopped
    environment:
      POSTGRES_USER: radar
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
      POSTGRES_DB: radar
    volumes:
      - radar-db:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U radar"]
      interval: 5s
      retries: 10
  caddy:
    image: caddy:2-alpine
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
    environment:
      RADAR_DOMAIN: ${RADAR_DOMAIN}
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy-data:/data
    depends_on:
      - app
volumes:
  radar-data:
  radar-db:
  caddy-data:
```

`docker/Caddyfile`:

```text
# docker/Caddyfile
{$RADAR_DOMAIN} {
	encode gzip
	reverse_proxy app:3000
}
```

`docker/.env.example`:

```bash
# docker/.env.example
# The hostname people use to reach Radar. Point its DNS at this server first.
RADAR_DOMAIN=radar.example.com
APP_URL=https://radar.example.com
# openssl rand -base64 48
AUTH_SECRET=
# openssl rand -hex 24
POSTGRES_PASSWORD=
SMTP_URL=
RESEND_API_KEY=
RETENTION_DAYS=90
DETECTION_THRESHOLD=70
AI_REFERRALS=on
```

Append `!docker/.env.example` and `docker/.env` handling to `.gitignore`: the root rule `.env*` already ignores `docker/.env`; add `!docker/.env.example`.

- [ ] **Step 3: README**

Replace `README.md` with:

````markdown
# Platinum Radar

See which AI agents visit your website: which ones, when, what they read, what they scroll and click, and whether they respect your `robots.txt`. Self-hosted, open source (AGPL-3.0).

## Run it on your own server

You need a Linux server with Docker and a hostname pointing at it.

```bash
git clone <this repo> platinum-radar
cd platinum-radar/docker
cp .env.example .env    # fill in RADAR_DOMAIN, APP_URL, AUTH_SECRET, POSTGRES_PASSWORD
docker compose up -d
```

Open `https://<your hostname>`, create the owner account, add a site, and paste the script tag into the site's pages.

Human visitors send nothing. Only visitors that look automated are recorded, and IP addresses from home networks are shortened before they are stored.

## Develop

```bash
docker compose -f docker/compose.dev.yml up -d
cp .env.example .env.local   # set AUTH_SECRET
npm install
npm run db:migrate
npm run dev
```

Tests: `npm test` (unit), `npm run test:db` (database), `npm run test:e2e` (browser).
````

- [ ] **Step 4: Build and run the container**

```bash
cd docker
cat > .env <<EOF
RADAR_DOMAIN=localhost
APP_URL=https://localhost
AUTH_SECRET=$(openssl rand -base64 48)
POSTGRES_PASSWORD=$(openssl rand -hex 24)
EOF
docker compose up -d --build
```

Run: `curl -sk https://localhost/api/health`
Expected: `{"ok":true}` (allow up to 30 seconds after start).

Run: `curl -sk https://localhost/a.js | head -c 80`
Expected: minified JavaScript starting with `(()=>{`, and `curl -sk https://localhost/a.js | grep -c __RADAR_CONFIG__` prints `0`.

Run: `docker compose logs app | grep "IP ranges loaded"`
Expected: one line naming the number of agents loaded.

Run: `docker compose exec app node -e "require('@node-rs/argon2').hash('x').then(h => console.log(h.slice(0, 9)))"`
Expected: `$argon2id`. If the module is missing from the standalone output, add `serverExternalPackages: ["@node-rs/argon2"]` to `next.config.ts`, rebuild, and rerun.

Run: `docker compose down` (keep volumes), `rm .env`.

- [ ] **Step 5: Full check and commit**

Run: `cd .. && npm test && npm run test:db && npm run typecheck && npm run lint && npm run test:e2e`
Expected: all pass.

```bash
git add -A
git commit -m "feat: Docker image, compose with Caddy, startup migrations, README"
```
