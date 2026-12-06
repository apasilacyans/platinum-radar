// src/lib/sites/queries.ts
import { and, desc, eq, gte, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { agentEvents } from "@/db/events";
import { aiReferrals } from "@/db/schema";

export function daysAgo(days: number, now = Date.now()): Date {
  return new Date(now - days * 86_400_000);
}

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
