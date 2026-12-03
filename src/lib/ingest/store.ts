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
