// src/db/partitions.ts
import { sql } from "drizzle-orm";
import type { Db } from "./index";

export type MonthPartition = { name: string; from: string; to: string };

// Partitions are created ahead of time: once rows for a month land in
// agent_events_default, Postgres refuses to create that month's partition.
export function monthPartitions(now: Date, ahead = 2, table = "agent_events"): MonthPartition[] {
  const out: MonthPartition[] = [];
  for (let i = 0; i <= ahead; i++) {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i, 1));
    const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i + 1, 1));
    const month = String(start.getUTCMonth() + 1).padStart(2, "0");
    out.push({
      name: `${table}_y${start.getUTCFullYear()}m${month}`,
      from: start.toISOString(),
      to: end.toISOString(),
    });
  }
  return out;
}

// Raw human pageviews are kept this many days before they are rolled up and dropped.
export const HUMAN_RAW_DAYS = 60;

// Exclusive upper bound of a month partition, read from its name (…_y2026m09 -> 2026-10-01).
// Returns null for names without a month suffix, such as the default partition.
export function partitionUpperBound(name: string): Date | null {
  const match = name.match(/_y(\d{4})m(\d{2})$/);
  if (!match) return null;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]), 1));
}

// IF NOT EXISTS is not atomic: two connections can both pass the check, and the loser fails
// with duplicate_table (42P07) or a unique violation on pg_type (23505). Either means it exists.
const ALREADY_EXISTS = new Set(["42P07", "23505"]);
const pgCode = (err: unknown): unknown =>
  (err as { code?: unknown })?.code ?? (err as { cause?: { code?: unknown } })?.cause?.code;

export async function ensurePartitions(db: Db, now: Date, table = "agent_events"): Promise<void> {
  for (const p of monthPartitions(now, 2, table)) {
    try {
      // Names and bounds are built from Date values above, never from input.
      await db.execute(
        sql.raw(
          `CREATE TABLE IF NOT EXISTS ${p.name} PARTITION OF ${table} FOR VALUES FROM ('${p.from}') TO ('${p.to}')`,
        ),
      );
    } catch (err) {
      if (!ALREADY_EXISTS.has(pgCode(err) as string)) throw err;
    }
  }
}

export function ensureHumanPartitions(db: Db, now: Date): Promise<void> {
  return ensurePartitions(db, now, "human_pageviews");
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
