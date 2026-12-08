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
