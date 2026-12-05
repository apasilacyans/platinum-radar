// src/lib/dashboard/overview.ts
// Read model for the overview page. Charts read daily_agent_stats, never raw events.
// Rows with path IS NULL are the daily totals; their visits are already distinct per
// agent, category and verification, so they can be summed. Path rows are never read here.
import { and, asc, desc, eq, gte, isNull, lte, sql, type SQL } from "drizzle-orm";
import type { Db } from "@/db";
import { dailyAgentStats } from "@/db/agent-stats";
import { aiReferrals } from "@/db/schema";
import type { DashboardQuery } from "./range";

const TOP_AGENTS = 10;

export type Overview = {
  days: { day: string; categories: { category: string; visits: number }[] }[];
  agents: { agent: string; visits: number }[];
  verification: { verification: string; visits: number }[];
  newcomers: string[];
  referrals: { source: string; count: number }[];
};

function utcDaysBetween(from: string, to: string): string[] {
  const [fy, fm, fd] = from.split("-").map(Number);
  const start = Date.UTC(fy, fm - 1, fd);
  const [ty, tm, td] = to.split("-").map(Number);
  const end = Date.UTC(ty, tm - 1, td);
  const days: string[] = [];
  for (let t = start; t <= end; t += 86_400_000) days.push(new Date(t).toISOString().slice(0, 10));
  return days;
}

export async function loadOverview(
  db: Db,
  scope: { teamId: string; siteId: string },
  query: DashboardQuery,
): Promise<Overview> {
  const t = dailyAgentStats;
  const site = and(eq(t.teamId, scope.teamId), eq(t.siteId, scope.siteId), isNull(t.path));
  const agentFilter: SQL | undefined = query.agent === null ? undefined : eq(t.agent, query.agent);

  // Days, top agents and verification honour every filter.
  const inRange = and(
    site,
    gte(t.day, query.from),
    lte(t.day, query.to),
    agentFilter,
    query.category === null ? undefined : eq(t.category, query.category),
    query.verification === null ? undefined : eq(t.verification, query.verification),
  );
  const visits = sql<number>`coalesce(sum(${t.visits}), 0)::int`;

  const [dayRows, agentRows, verificationRows, firstSeenRows, referralRows] = await Promise.all([
    db
      .select({ day: t.day, category: t.category, visits })
      .from(t)
      .where(inRange)
      .groupBy(t.day, t.category)
      .orderBy(asc(t.day), desc(visits), asc(t.category)),
    db
      .select({ agent: t.agent, visits })
      .from(t)
      .where(inRange)
      .groupBy(t.agent)
      .orderBy(desc(visits), asc(t.agent))
      .limit(TOP_AGENTS),
    db
      .select({ verification: t.verification, visits })
      .from(t)
      .where(inRange)
      .groupBy(t.verification)
      .orderBy(desc(visits), asc(t.verification)),
    // Newcomers: first day ever seen on this site, ignoring category and verification.
    db
      .select({ agent: t.agent })
      .from(t)
      .where(and(site, agentFilter))
      .groupBy(t.agent)
      .having(and(gte(sql`min(${t.day})`, query.from), lte(sql`min(${t.day})`, query.to)))
      .orderBy(asc(t.agent)),
    // Referrals ignore agent, category and verification.
    db
      .select({ source: aiReferrals.source, count: sql<number>`coalesce(sum(${aiReferrals.count}), 0)::int` })
      .from(aiReferrals)
      .where(
        and(
          eq(aiReferrals.teamId, scope.teamId),
          eq(aiReferrals.siteId, scope.siteId),
          gte(aiReferrals.day, query.from),
          lte(aiReferrals.day, query.to),
        ),
      )
      .groupBy(aiReferrals.source)
      .orderBy(desc(sql`sum(${aiReferrals.count})`), asc(aiReferrals.source)),
  ]);

  const byDay = new Map<string, { category: string; visits: number }[]>();
  for (const row of dayRows) {
    const list = byDay.get(row.day) ?? [];
    list.push({ category: row.category, visits: row.visits });
    byDay.set(row.day, list);
  }

  return {
    days: utcDaysBetween(query.from, query.to).map((day) => ({ day, categories: byDay.get(day) ?? [] })),
    agents: agentRows,
    verification: verificationRows,
    newcomers: firstSeenRows.map((r) => r.agent),
    referrals: referralRows,
  };
}
