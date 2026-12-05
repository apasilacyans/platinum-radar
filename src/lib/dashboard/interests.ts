// src/lib/dashboard/interests.ts
// Read model for the interests screen: what agents read, grouped into a fixed list of topics.
// Sources:
//  - path rows in daily_agent_stats (path IS NOT NULL): each pathname is classified once and
//    contributes that row's `visits`.
//  - raw events, only while the range is inside retention: each `copy` event adds one for its
//    text (raw.data.text), each `pageview` adds one per value of the q, s, search and query params.
// The agent, category and verification filters apply to all sources; everything is scoped by
// team and site.
import { and, eq, gte, isNotNull, lt, lte, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { dailyAgentStats } from "@/db/agent-stats";
import { agentEvents } from "@/db/events";
import { insideRetention, type DashboardQuery } from "./range";

type Scope = { teamId: string; siteId: string };

const DAY_MS = 86_400_000;
const SEARCH_PARAMS = ["q", "s", "search", "query"] as const;

// Spec order. `other` has no keywords and is the fallback.
export const TOPICS = ["pricing", "contact", "hours", "location", "products", "about", "policies", "other"] as const;
export type Topic = (typeof TOPICS)[number];

const KEYWORDS: Record<Exclude<Topic, "other">, readonly string[]> = {
  pricing: ["price", "pricing", "plan", "billing"],
  contact: ["contact", "support", "email"],
  hours: ["hour", "hours", "opening"],
  location: ["location", "address", "map", "store"],
  products: ["product", "products", "shop", "catalog", "item"],
  about: ["about", "team", "company"],
  policies: ["privacy", "terms", "policy", "legal"],
};

// Whole words only, so "planning" and "platinum" do not match "plan". Topics are tried in spec
// order and the first topic with any keyword among the words wins ("contact pricing" is
// pricing). Text with no keyword is `other`.
export function classifyTopic(text: string): Topic {
  const words = new Set(text.toLowerCase().split(/[^a-z0-9]+/));
  for (const topic of TOPICS) {
    if (topic !== "other" && KEYWORDS[topic].some((keyword) => words.has(keyword))) return topic;
  }
  return "other";
}

export type InterestsReport = {
  topics: { topic: string; count: number }[];
  rawNote: "shown" | "older";
};

function dayStart(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

export async function loadInterests(
  db: Db,
  scope: Scope,
  query: DashboardQuery,
  now: Date,
  retentionDays: number,
): Promise<InterestsReport> {
  const counts = new Map<Topic, number>();
  const add = (topic: Topic, n: number) => counts.set(topic, (counts.get(topic) ?? 0) + n);

  const t = dailyAgentStats;
  const pathRows = await db
    .select({ path: sql<string>`${t.path}`, visits: sql<number>`coalesce(sum(${t.visits}), 0)::int` })
    .from(t)
    .where(
      and(
        eq(t.teamId, scope.teamId),
        eq(t.siteId, scope.siteId),
        isNotNull(t.path),
        gte(t.day, query.from),
        lte(t.day, query.to),
        query.agent === null ? undefined : eq(t.agent, query.agent),
        query.category === null ? undefined : eq(t.category, query.category),
        query.verification === null ? undefined : eq(t.verification, query.verification),
      ),
    )
    .groupBy(t.path);
  for (const row of pathRows) add(classifyTopic(row.path), row.visits);

  const showRaw = insideRetention(query.from, now, retentionDays);
  if (showRaw) {
    const e = agentEvents;
    const scoped = and(
      eq(e.teamId, scope.teamId),
      eq(e.siteId, scope.siteId),
      gte(e.ts, dayStart(query.from)),
      lt(e.ts, new Date(dayStart(query.to).getTime() + DAY_MS)),
      query.agent === null ? undefined : eq(e.agent, query.agent),
      query.category === null ? undefined : eq(e.category, query.category),
      query.verification === null ? undefined : eq(e.verification, query.verification),
    );

    const copyText = sql<string>`${e.raw}->'data'->>'text'`;
    const copies = await db
      .select({ text: copyText, count: sql<number>`count(*)::int` })
      .from(e)
      .where(and(scoped, eq(e.type, "copy"), sql`${copyText} is not null`))
      .groupBy(copyText);
    // A blank copy or an empty search value says nothing, so it is skipped, not counted as `other`.
    for (const row of copies) {
      if (row.text !== "") add(classifyTopic(row.text), row.count);
    }

    // Only pageviews that carry a query string can hold a search param.
    const searches = await db
      .select({ path: e.path, count: sql<number>`count(*)::int` })
      .from(e)
      .where(and(scoped, eq(e.type, "pageview"), sql`position('?' in ${e.path}) > 0`))
      .groupBy(e.path);
    for (const row of searches) {
      const queryString = row.path.slice(row.path.indexOf("?") + 1).split("#")[0];
      const params = new URLSearchParams(queryString);
      for (const name of SEARCH_PARAMS) {
        for (const value of params.getAll(name)) {
          if (value !== "") add(classifyTopic(value), row.count);
        }
      }
    }
  }

  return {
    topics: TOPICS.flatMap((topic) => {
      const count = counts.get(topic) ?? 0;
      return count > 0 ? [{ topic, count }] : [];
    }),
    rawNote: showRaw ? "shown" : "older",
  };
}
