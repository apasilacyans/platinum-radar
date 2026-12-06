// src/lib/dashboard/pages.ts
// Read model for the pages screen: paths agents read, clicks on those paths, and sitemap
// URLs nobody opened (blind spots).
// Path rows in daily_agent_stats (path IS NOT NULL) carry pageviews and max_scroll per day,
// agent, category and verification. Clicks only exist as raw events, so they are shown only
// while the range is inside retention. Blind spots ignore the dashboard filters.
import { and, desc, eq, gt, gte, inArray, isNotNull, lt, lte, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { dailyAgentStats } from "@/db/agent-stats";
import { agentEvents } from "@/db/events";
import { sites } from "@/db/schema";
import type { FetchLike } from "@/lib/http";
import { lastDays } from "@/lib/human/queries";
import type { ResolveHost } from "@/lib/sites/files";
import { blindSpots } from "@/lib/sites/sitemap";
import { insideRetention, type DashboardQuery } from "./range";

const PATH_LIMIT = 100;
const AGENTS_PER_PATH = 5;
const CLICKS_PER_PATH = 5;
const BLIND_SPOT_DAYS = 30;
const DAY_MS = 86_400_000;

type Scope = { teamId: string; siteId: string };

export type PagesReport = {
  paths: {
    path: string;
    pageviews: number;
    agents: { agent: string; pageviews: number }[];
    moreAgents: number;
    averageScroll: number | null;
    clicks: { selector: string; tag: string; text: string; count: number }[];
  }[];
  clicksNote: "shown" | "older";
  blind: { paths: string[] } | { error: "unreadable" };
};

function dayStart(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

export async function loadPages(
  db: Db,
  scope: Scope,
  query: DashboardQuery,
  now: Date,
  retentionDays: number,
  fetchImpl: FetchLike = fetch,
  resolveHost?: ResolveHost,
): Promise<PagesReport> {
  const t = dailyAgentStats;
  const site = and(eq(t.teamId, scope.teamId), eq(t.siteId, scope.siteId), isNotNull(t.path));
  const filters = and(
    gte(t.day, query.from),
    lte(t.day, query.to),
    query.agent === null ? undefined : eq(t.agent, query.agent),
    query.category === null ? undefined : eq(t.category, query.category),
    query.verification === null ? undefined : eq(t.verification, query.verification),
  );
  const pageviews = sql<number>`coalesce(sum(${t.pageviews}), 0)::int`;

  // Top paths by summed pageviews, then a stable order by path.
  const topPaths = await db
    .select({
      path: sql<string>`${t.path}`,
      pageviews,
      // Pageview-weighted average over rows that have a scroll depth. Null when no such row has weight.
      averageScroll: sql<number | null>`(sum(${t.pageviews}::float8 * ${t.maxScroll}) filter (where ${t.maxScroll} is not null)) / nullif(sum(${t.pageviews}) filter (where ${t.maxScroll} is not null), 0)`.mapWith(
        (v) => (v === null ? null : Number(v)),
      ),
    })
    .from(t)
    .where(and(site, filters))
    .groupBy(t.path)
    .orderBy(desc(pageviews), t.path)
    .limit(PATH_LIMIT);

  const paths = topPaths.map((p) => p.path);
  const showClicks = insideRetention(query.from, now, retentionDays);

  const [agentRows, clickRows, known, siteRow] = await Promise.all([
    paths.length === 0
      ? []
      : db
          .select({ path: sql<string>`${t.path}`, agent: t.agent, pageviews })
          .from(t)
          .where(and(site, filters, inArray(t.path, paths)))
          .groupBy(t.path, t.agent),
    showClicks && paths.length > 0 ? loadClicks(db, scope, query, paths) : [],
    // Paths agents did read in the last 30 UTC days on this site, regardless of dashboard filters.
    db
      .selectDistinct({ path: sql<string>`${t.path}` })
      .from(t)
      .where(
        and(
          site,
          gt(t.pageviews, 0),
          gte(t.day, lastDays(now, BLIND_SPOT_DAYS).from),
          lte(t.day, lastDays(now, BLIND_SPOT_DAYS).to),
        ),
      ),
    db
      .select({ domain: sites.domain })
      .from(sites)
      .where(and(eq(sites.id, scope.siteId), eq(sites.teamId, scope.teamId))),
  ]);

  const agentsByPath = new Map<string, { agent: string; pageviews: number }[]>();
  for (const row of agentRows) {
    const list = agentsByPath.get(row.path) ?? [];
    list.push({ agent: row.agent, pageviews: row.pageviews });
    agentsByPath.set(row.path, list);
  }
  const clicksByPath = new Map<string, PagesReport["paths"][number]["clicks"]>();
  for (const row of clickRows) {
    const list = clicksByPath.get(row.path) ?? [];
    list.push({ selector: row.selector, tag: row.tag, text: row.text, count: row.count });
    clicksByPath.set(row.path, list);
  }

  const domain = siteRow[0]?.domain;
  const blind = domain
    ? await blindSpots(domain, new Set(known.map((k) => k.path)), fetchImpl, resolveHost, now)
    : ({ error: "unreadable" } as const);

  return {
    paths: topPaths.map((p) => {
      const agents = (agentsByPath.get(p.path) ?? []).sort(
        (a, b) => b.pageviews - a.pageviews || (a.agent < b.agent ? -1 : a.agent > b.agent ? 1 : 0),
      );
      return {
        path: p.path,
        pageviews: p.pageviews,
        agents: agents.slice(0, AGENTS_PER_PATH),
        moreAgents: Math.max(0, agents.length - AGENTS_PER_PATH),
        averageScroll: p.averageScroll,
        clicks: clicksByPath.get(p.path) ?? [],
      };
    }),
    clicksNote: showClicks ? "shown" : "older",
    blind,
  };
}

// Browser-agent clicks per pathname and selector, top 5 selectors per path.
// The event path may carry a query string or fragment; the rollup keys paths by pathname only
// (split on ? or #, cap 2048, empty is "/"), so the same rule is applied here.
async function loadClicks(db: Db, scope: Scope, query: DashboardQuery, paths: string[]) {
  const e = agentEvents;
  const pathname = sql`case when left(split_part(split_part(${e.path}, '?', 1), '#', 1), 2048) = '' then '/' else left(split_part(split_part(${e.path}, '?', 1), '#', 1), 2048) end`;
  const clicks = db
    .select({
      path: sql<string>`${pathname}`.as("path"),
      selector: sql<string>`${e.raw}->'data'->>'selector'`.as("selector"),
      tag: sql<string>`coalesce(min(${e.raw}->'data'->>'tag'), '')`.as("tag"),
      text: sql<string>`coalesce(min(${e.raw}->'data'->>'text'), '')`.as("text"),
      count: sql<number>`count(*)::int`.as("count"),
    })
    .from(e)
    .where(
      and(
        eq(e.teamId, scope.teamId),
        eq(e.siteId, scope.siteId),
        eq(e.type, "click"),
        eq(e.category, "browser_agent"),
        gte(e.ts, dayStart(query.from)),
        lt(e.ts, new Date(dayStart(query.to).getTime() + DAY_MS)),
        sql`${e.raw}->'data'->>'selector' is not null`,
        query.agent === null ? undefined : eq(e.agent, query.agent),
        query.verification === null ? undefined : eq(e.verification, query.verification),
      ),
    )
    .groupBy(sql`1`, sql`2`)
    .as("clicks");

  const ranked = db
    .select({
      path: clicks.path,
      selector: clicks.selector,
      tag: clicks.tag,
      text: clicks.text,
      count: clicks.count,
      rank: sql<number>`row_number() over (partition by ${clicks.path} order by ${clicks.count} desc, ${clicks.selector})`.as("rank"),
    })
    .from(clicks)
    .where(inArray(clicks.path, paths))
    .as("ranked");

  return db
    .select({ path: ranked.path, selector: ranked.selector, tag: ranked.tag, text: ranked.text, count: ranked.count })
    .from(ranked)
    .where(lte(ranked.rank, CLICKS_PER_PATH))
    .orderBy(ranked.path, ranked.rank);
}
