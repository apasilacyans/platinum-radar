// src/lib/dashboard/agents.ts
// Read model for the agents list and an agent's history.
// Rows in daily_agent_stats with path IS NULL are the daily totals: their visits are
// distinct per agent, category and verification, so they can be summed. Path rows are
// only used to count pages and are never added into visit totals.
import { and, asc, desc, eq, gt, gte, isNotNull, isNull, lt, lte, sql, type SQL } from "drizzle-orm";
import type { Db } from "@/db";
import { dailyAgentStats } from "@/db/agent-stats";
import { agentEvents } from "@/db/events";
import { insideRetention, type DashboardQuery } from "./range";

const HISTORY_VISIT_LIMIT = 100;
const DAY_MS = 86_400_000;

type Scope = { teamId: string; siteId: string };

export type AgentRow = {
  agent: string;
  visits: number;
  pages: number;
  firstSeen: string;
  lastSeen: string;
  verifiedPercent: number;
  robotsViolations: number;
  llmsHits: number;
};

export type AgentHistory =
  | { kind: "visits"; visits: { visitId: string; startedAt: Date }[] }
  | { kind: "days"; days: { day: string; visits: number; pageviews: number }[] };

export async function loadAgents(db: Db, scope: Scope, query: DashboardQuery): Promise<AgentRow[]> {
  const t = dailyAgentStats;
  const site = and(eq(t.teamId, scope.teamId), eq(t.siteId, scope.siteId));
  const filters = and(
    gte(t.day, query.from),
    lte(t.day, query.to),
    query.agent === null ? undefined : eq(t.agent, query.agent),
    query.category === null ? undefined : eq(t.category, query.category),
    query.verification === null ? undefined : eq(t.verification, query.verification),
  );
  const visits = sql<number>`coalesce(sum(${t.visits}), 0)::int`;

  const [totalRows, pageRows, seenRows] = await Promise.all([
    // Daily totals in the filtered range.
    db
      .select({
        agent: t.agent,
        visits,
        verifiedVisits: sql<number>`coalesce(sum(${t.visits}) filter (where ${t.verification} = 'verified'), 0)::int`,
        robotsViolations: sql<number>`coalesce(sum(${t.robotsViolations}), 0)::int`,
        llmsHits: sql<number>`coalesce(sum(${t.llmsHits}), 0)::int`,
      })
      .from(t)
      .where(and(site, isNull(t.path), filters))
      .groupBy(t.agent),
    // Pages: distinct paths that were actually viewed in the filtered range.
    db
      .select({ agent: t.agent, pages: sql<number>`count(distinct ${t.path})::int` })
      .from(t)
      .where(and(site, isNotNull(t.path), gt(t.pageviews, 0), filters))
      .groupBy(t.agent),
    // First and last day over the whole history of the site, ignoring range and filters.
    db
      .select({ agent: t.agent, firstSeen: sql<string>`min(${t.day})::text`, lastSeen: sql<string>`max(${t.day})::text` })
      .from(t)
      .where(and(site, isNull(t.path)))
      .groupBy(t.agent),
  ]);

  const pages = new Map(pageRows.map((r) => [r.agent, r.pages]));
  const seen = new Map(seenRows.map((r) => [r.agent, r]));

  return totalRows
    .map((row): AgentRow => {
      const range = seen.get(row.agent);
      return {
        agent: row.agent,
        visits: row.visits,
        pages: pages.get(row.agent) ?? 0,
        // A listed agent always has a null-path row, so the history query always finds it.
        firstSeen: range?.firstSeen ?? query.from,
        lastSeen: range?.lastSeen ?? query.to,
        verifiedPercent: row.visits === 0 ? 0 : Math.round((100 * row.verifiedVisits) / row.visits),
        robotsViolations: row.robotsViolations,
        llmsHits: row.llmsHits,
      };
    })
    .sort((a, b) => b.visits - a.visits || (a.agent < b.agent ? -1 : a.agent > b.agent ? 1 : 0));
}

function dayStart(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

export async function loadAgentHistory(
  db: Db,
  scope: Scope,
  agent: string,
  query: DashboardQuery,
  now: Date,
  retentionDays: number,
): Promise<AgentHistory> {
  if (insideRetention(query.from, now, retentionDays)) {
    // Raw events still exist: list distinct visits, most recently active (max ts) first.
    // startedAt is the visit's first event in the range.
    const e = agentEvents;
    const lastTs = sql<Date>`max(${e.ts})`.mapWith(e.ts);
    const firstTs = sql<Date>`min(${e.ts})`.mapWith(e.ts);
    const rows = await db
      .select({ visitId: e.visitId, startedAt: firstTs })
      .from(e)
      .where(
        and(
          eq(e.teamId, scope.teamId),
          eq(e.siteId, scope.siteId),
          eq(e.agent, agent),
          gte(e.ts, dayStart(query.from)),
          lt(e.ts, new Date(dayStart(query.to).getTime() + DAY_MS)),
          query.category === null ? undefined : eq(e.category, query.category),
          query.verification === null ? undefined : eq(e.verification, query.verification),
        ),
      )
      .groupBy(e.visitId)
      .orderBy(desc(lastTs), asc(e.visitId))
      .limit(HISTORY_VISIT_LIMIT);
    return { kind: "visits", visits: rows };
  }

  // Raw events are gone: fall back to daily totals, which carry no visit ids.
  const t = dailyAgentStats;
  const filters: (SQL | undefined)[] = [
    eq(t.teamId, scope.teamId),
    eq(t.siteId, scope.siteId),
    eq(t.agent, agent),
    isNull(t.path),
    gte(t.day, query.from),
    lte(t.day, query.to),
    query.category === null ? undefined : eq(t.category, query.category),
    query.verification === null ? undefined : eq(t.verification, query.verification),
  ];
  const days = await db
    .select({
      day: t.day,
      visits: sql<number>`coalesce(sum(${t.visits}), 0)::int`,
      pageviews: sql<number>`coalesce(sum(${t.pageviews}), 0)::int`,
    })
    .from(t)
    .where(and(...filters))
    .groupBy(t.day)
    .orderBy(desc(t.day));
  return { kind: "days", days };
}
