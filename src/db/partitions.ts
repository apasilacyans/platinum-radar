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
