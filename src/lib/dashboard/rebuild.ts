// src/lib/dashboard/rebuild.ts
// Writes daily_agent_stats from raw agent_events, one site per transaction.
// Raw events are never deleted here.
import { and, eq, gte, lt } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { Pool, PoolClient } from "pg";
import type { Db } from "@/db";
import { dailyAgentStats } from "@/db/agent-stats";
import { agentEvents } from "@/db/events";
import { rollupAgentHits, type AgentHit } from "./rollup";

export const AGENT_ROLLUP_LOCK = 7_274_003;

const MS_PER_DAY = 86_400_000;
const INSERT_CHUNK = 1000;
const FINALIZE_RETRIES = 3;
const FINALIZE_RETRY_MS = 100;

type SiteDay = { siteId: string; day: string };

function utcDayString(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function utcDayStart(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

// Business rule: scroll depth lives in raw.data.depth and only counts when it is a number.
function depthOf(raw: Record<string, unknown>): number | null {
  const data = raw?.data;
  if (typeof data !== "object" || data === null) return null;
  const depth = (data as Record<string, unknown>).depth;
  return typeof depth === "number" ? depth : null;
}

export async function rebuildAgentDay(db: Db, pool: Pool, day: string): Promise<"rebuilt" | "busy"> {
  const start = utcDayStart(day);
  const end = new Date(start.getTime() + MS_PER_DAY);
  return withAgentLock(pool, async (client) => {
    const sites = await client.query<{ site_id: string }>(
      `SELECT DISTINCT site_id FROM agent_events WHERE ts >= $1 AND ts < $2
       UNION
       SELECT site_id FROM daily_agent_stats WHERE day = $3`,
      [start, end, day],
    );
    await replaceSiteDays(
      client,
      sites.rows.map((row) => ({ siteId: row.site_id, day })),
    );
  });
}

export async function catchUpAgentRollups(db: Db, pool: Pool, now: Date): Promise<void> {
  void now;
  await withAgentLock(pool, async (client) => {
    // A site-day is missing when it has raw events and no daily_agent_stats row.
    const missing = await client.query<{ site_id: string; day: string }>(
      `SELECT DISTINCT e.site_id, (e.ts AT TIME ZONE 'UTC')::date::text AS day
       FROM agent_events e
       WHERE NOT EXISTS (
         SELECT 1 FROM daily_agent_stats d
         WHERE d.site_id = e.site_id
           AND d.day = (e.ts AT TIME ZONE 'UTC')::date
       )
       ORDER BY 2, 1`,
    );
    await replaceSiteDays(
      client,
      missing.rows.map((row) => ({ siteId: row.site_id, day: row.day })),
    );
  });
}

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

export async function finalizeAgentYesterday(db: Db, pool: Pool, now: Date): Promise<void> {
  const yesterday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1));
  const day = utcDayString(yesterday);
  let result = await rebuildAgentDay(db, pool, day);
  for (let retry = 0; retry < FINALIZE_RETRIES && result === "busy"; retry++) {
    await new Promise((resolve) => setTimeout(resolve, FINALIZE_RETRY_MS));
    result = await rebuildAgentDay(db, pool, day);
  }
  if (result !== "rebuilt") {
    console.error("agent yesterday rollup skipped: lock busy");
  }
}

type LockedClient = PoolClient;

// Takes the advisory lock on a dedicated connection. If the unlock fails the
// connection is destroyed so the session-level lock cannot leak back into the pool.
async function withAgentLock(
  pool: Pool,
  body: (client: LockedClient) => Promise<void>,
): Promise<"rebuilt" | "busy"> {
  const client = await pool.connect();
  let held = false;
  try {
    const locked = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_lock($1) AS locked", [
      AGENT_ROLLUP_LOCK,
    ]);
    if (!locked.rows[0].locked) return "busy";
    held = true;
    await body(client);
    return "rebuilt";
  } finally {
    let destroy: unknown;
    if (held) {
      try {
        await client.query("SELECT pg_advisory_unlock($1)", [AGENT_ROLLUP_LOCK]);
      } catch (err) {
        destroy = err;
      }
    }
    if (destroy !== undefined) client.release(destroy instanceof Error ? destroy : true);
    else client.release();
  }
}

// One transaction per site-day: a failure is logged and skipped; if every one fails, throw.
async function replaceSiteDays(client: LockedClient, targets: SiteDay[]): Promise<void> {
  const tx = drizzle(client);
  let committed = 0;
  for (const { siteId, day } of targets) {
    try {
      await client.query("BEGIN");
      await replaceSiteDay(tx, siteId, day);
      await client.query("COMMIT");
      committed += 1;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      console.error("agent rollup failed for site", siteId, day, err);
    }
  }
  if (targets.length > 0 && committed === 0) {
    throw new Error("agent rollup failed for every site");
  }
}

async function replaceSiteDay(tx: NodePgDatabase<Record<string, never>>, siteId: string, day: string): Promise<void> {
  const start = utcDayStart(day);
  const end = new Date(start.getTime() + MS_PER_DAY);
  const raw = await tx
    .select({
      teamId: agentEvents.teamId,
      siteId: agentEvents.siteId,
      ts: agentEvents.ts,
      visitId: agentEvents.visitId,
      agent: agentEvents.agent,
      category: agentEvents.category,
      verification: agentEvents.verification,
      type: agentEvents.type,
      path: agentEvents.path,
      robotsAllowed: agentEvents.robotsAllowed,
      isLlms: agentEvents.isLlms,
      raw: agentEvents.raw,
    })
    .from(agentEvents)
    .where(and(eq(agentEvents.siteId, siteId), gte(agentEvents.ts, start), lt(agentEvents.ts, end)));

  // Rebuild replaces the site's rows for the day. With no raw events the rollup is empty,
  // so existing stats for that site-day are deleted and nothing is inserted.
  const hits: AgentHit[] = raw.map((row) => ({
    teamId: row.teamId,
    siteId: row.siteId,
    ts: row.ts,
    visitId: row.visitId,
    agent: row.agent,
    category: row.category,
    verification: row.verification,
    type: row.type,
    path: row.path,
    robotsAllowed: row.robotsAllowed,
    isLlms: row.isLlms,
    depth: depthOf(row.raw),
  }));
  const rows = rollupAgentHits(hits);

  await tx.delete(dailyAgentStats).where(and(eq(dailyAgentStats.siteId, siteId), eq(dailyAgentStats.day, day)));
  for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
    await tx.insert(dailyAgentStats).values(rows.slice(i, i + INSERT_CHUNK));
  }
}
