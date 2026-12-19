// src/lib/dashboard/visits.ts
// Read model for the visits page: a list of recent visits and one visit opened as a timeline.
// Raw events only exist inside the retention window, so older ranges return { kind: "older" }.
import { and, asc, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { agentEvents } from "@/db/events";
import { insideRetention, type DashboardQuery } from "./range";

const VISIT_LIMIT = 100;
const DAY_MS = 86_400_000;
const STEP_TYPES = ["pageview", "scroll", "click", "copy"];

type Scope = { teamId: string; siteId: string };

export type VisitStep = { ts: Date; elapsedMs: number; type: string; label: string };

export type VisitSummary = { visitId: string; agent: string; at: Date };

export type VisitReport =
  | { kind: "older" }
  | { kind: "visits"; visitIds: string[]; visits: VisitSummary[]; steps: VisitStep[] };

function dayStart(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

function pathname(path: string): string {
  return path.split(/[?#]/)[0].slice(0, 2048) || "/";
}

// Reads raw.data.<key> as a string; missing or non-string values become "".
function dataField(raw: Record<string, unknown>, key: string): string {
  const data = raw.data;
  if (typeof data !== "object" || data === null) return "";
  const value = (data as Record<string, unknown>)[key];
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

function label(type: string, path: string, raw: Record<string, unknown>): string {
  switch (type) {
    case "pageview":
      return pathname(path);
    case "scroll":
      return dataField(raw, "depth");
    case "click":
      return `${dataField(raw, "tag")} ${dataField(raw, "text")}`.trim();
    default:
      return dataField(raw, "text");
  }
}

export async function loadVisits(
  db: Db,
  scope: Scope,
  query: DashboardQuery,
  now: Date,
  retentionDays: number,
): Promise<VisitReport> {
  if (!insideRetention(query.from, now, retentionDays)) return { kind: "older" };

  const e = agentEvents;
  const site = and(eq(e.teamId, scope.teamId), eq(e.siteId, scope.siteId));
  const lastTs = sql<Date>`max(${e.ts})`.mapWith(e.ts);

  // Most recently active visits first; the id breaks ties so the order is stable.
  const visitRows = await db
    .select({
      visitId: e.visitId,
      at: lastTs,
      // The latest event names the visit. A visit is one agent.
      agent: sql<string>`(array_agg(${e.agent} ORDER BY ${e.ts} DESC))[1]`,
    })
    .from(e)
    .where(
      and(
        site,
        gte(e.ts, dayStart(query.from)),
        lt(e.ts, new Date(dayStart(query.to).getTime() + DAY_MS)),
        query.agent === null ? undefined : eq(e.agent, query.agent),
        query.category === null ? undefined : eq(e.category, query.category),
        query.verification === null ? undefined : eq(e.verification, query.verification),
      ),
    )
    .groupBy(e.visitId)
    .orderBy(desc(lastTs), asc(e.visitId))
    .limit(VISIT_LIMIT);
  const visits = visitRows.map((row) => ({ visitId: row.visitId, agent: row.agent, at: row.at }));
  const visitIds = visits.map((row) => row.visitId);

  const open = query.visit !== null && visitIds.includes(query.visit) ? query.visit : visitIds[0];
  if (open === undefined) return { kind: "visits", visitIds, visits, steps: [] };

  const rows = await db
    .select({ id: e.id, ts: e.ts, type: e.type, path: e.path, raw: e.raw })
    .from(e)
    .where(and(site, eq(e.visitId, open), inArray(e.type, STEP_TYPES)))
    .orderBy(asc(e.ts), asc(e.id));
  const first = rows[0]?.ts.getTime() ?? 0;
  const steps = rows.map((r) => ({
    ts: r.ts,
    elapsedMs: r.ts.getTime() - first,
    type: r.type,
    label: label(r.type, r.path, r.raw),
  }));
  return { kind: "visits", visitIds, visits, steps };
}
