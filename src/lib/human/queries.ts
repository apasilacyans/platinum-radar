// src/lib/human/queries.ts
import { and, desc, eq, gte, lt, lte, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { agentEvents } from "@/db/events";
import {
  humanDaily,
  humanDailyCountries,
  humanDailyDevices,
  humanDailyPages,
  humanDailySources,
} from "@/db/human";

const MS_PER_DAY = 86_400_000;
const LIST_LIMIT = 10;

export type HumanPanel = {
  summary: {
    uniques: number;
    visits: number;
    pageviews: number;
    bounces: number;
    engagedSeconds: number;
  };
  previous: HumanPanel["summary"];
  previousAgents: number;
  days: { day: string; humans: number; agents: number }[];
  pages: { label: string; pageviews: number }[];
  sources: { label: string; pageviews: number }[];
  countries: { label: string; pageviews: number }[];
  devices: { device: string; browser: string; os: string; pageviews: number }[];
  seen: boolean;
};

function addUtcDays(day: string, n: number): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date + n)).toISOString().slice(0, 10);
}

function inclusiveLength(from: string, to: string): number {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / MS_PER_DAY) + 1;
}

export function lastDays(now: Date, days: number): { from: string; to: string } {
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString().slice(0, 10);
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (days - 1)))
    .toISOString()
    .slice(0, 10);
  return { from, to };
}

export function previousWindow(range: { from: string; to: string }): { from: string; to: string } {
  const length = inclusiveLength(range.from, range.to);
  return { from: addUtcDays(range.from, -length), to: addUtcDays(range.from, -1) };
}

const emptySummary = (): HumanPanel["summary"] => ({
  uniques: 0,
  visits: 0,
  pageviews: 0,
  bounces: 0,
  engagedSeconds: 0,
});

function sumDaily(
  rows: { uniques: number; visits: number; pageviews: number; bounces: number; engagedSeconds: number }[],
): HumanPanel["summary"] {
  const summary = emptySummary();
  for (const row of rows) {
    summary.uniques += row.uniques;
    summary.visits += row.visits;
    summary.pageviews += row.pageviews;
    summary.bounces += row.bounces;
    summary.engagedSeconds += row.engagedSeconds;
  }
  return summary;
}

function sourceLabel(isOther: boolean, referrerHost: string | null, utmSource: string | null): string {
  if (isOther) return "Other";
  if (referrerHost == null && utmSource == null) return "Direct";
  if (referrerHost != null && utmSource != null) return `${referrerHost} / ${utmSource}`;
  return referrerHost ?? utmSource ?? "Direct";
}

function topLabeled(
  rows: { label: string; pageviews: number; isOther: boolean }[],
): { label: string; pageviews: number }[] {
  let otherViews = 0;
  const named: { label: string; pageviews: number }[] = [];
  for (const row of rows) {
    if (row.isOther) otherViews += row.pageviews;
    else named.push({ label: row.label, pageviews: row.pageviews });
  }
  named.sort((a, b) => b.pageviews - a.pageviews || a.label.localeCompare(b.label));
  const top = named.slice(0, LIST_LIMIT);
  if (otherViews > 0) top.push({ label: "Other", pageviews: otherViews });
  return top;
}

export async function humanPanel(db: Db, siteId: string, range: { from: string; to: string }): Promise<HumanPanel> {
  const previous = previousWindow(range);
  const start = new Date(`${range.from}T00:00:00.000Z`);
  const end = new Date(`${addUtcDays(range.to, 1)}T00:00:00.000Z`);
  const agentDay = sql<string>`(${agentEvents.ts} AT TIME ZONE 'UTC')::date::text`;
  const pageviewsPages = sql<number>`sum(${humanDailyPages.pageviews})::int`;
  const pageviewsSources = sql<number>`sum(${humanDailySources.pageviews})::int`;
  const pageviewsCountries = sql<number>`sum(${humanDailyCountries.pageviews})::int`;
  const pageviewsDevices = sql<number>`sum(${humanDailyDevices.pageviews})::int`;

  const prevStart = new Date(`${previous.from}T00:00:00.000Z`);
  const [currentRows, previousRows, pageRows, sourceRows, countryRows, deviceRows, agentRows, previousAgentRows, seenResult] =
    await Promise.all([
      db
        .select()
        .from(humanDaily)
        .where(and(eq(humanDaily.siteId, siteId), gte(humanDaily.day, range.from), lte(humanDaily.day, range.to))),
      db
        .select()
        .from(humanDaily)
        .where(
          and(eq(humanDaily.siteId, siteId), gte(humanDaily.day, previous.from), lte(humanDaily.day, previous.to)),
        ),
      db
        .select({
          path: humanDailyPages.path,
          isOther: humanDailyPages.isOther,
          pageviews: pageviewsPages,
        })
        .from(humanDailyPages)
        .where(
          and(eq(humanDailyPages.siteId, siteId), gte(humanDailyPages.day, range.from), lte(humanDailyPages.day, range.to)),
        )
        .groupBy(humanDailyPages.path, humanDailyPages.isOther)
        .orderBy(desc(pageviewsPages)),
      db
        .select({
          referrerHost: humanDailySources.referrerHost,
          utmSource: humanDailySources.utmSource,
          isOther: humanDailySources.isOther,
          pageviews: pageviewsSources,
        })
        .from(humanDailySources)
        .where(
          and(
            eq(humanDailySources.siteId, siteId),
            gte(humanDailySources.day, range.from),
            lte(humanDailySources.day, range.to),
          ),
        )
        .groupBy(humanDailySources.referrerHost, humanDailySources.utmSource, humanDailySources.isOther)
        .orderBy(desc(pageviewsSources)),
      db
        .select({
          country: humanDailyCountries.country,
          pageviews: pageviewsCountries,
        })
        .from(humanDailyCountries)
        .where(
          and(
            eq(humanDailyCountries.siteId, siteId),
            gte(humanDailyCountries.day, range.from),
            lte(humanDailyCountries.day, range.to),
          ),
        )
        .groupBy(humanDailyCountries.country)
        .orderBy(desc(pageviewsCountries)),
      db
        .select({
          device: humanDailyDevices.device,
          browser: humanDailyDevices.browser,
          os: humanDailyDevices.os,
          pageviews: pageviewsDevices,
        })
        .from(humanDailyDevices)
        .where(
          and(
            eq(humanDailyDevices.siteId, siteId),
            gte(humanDailyDevices.day, range.from),
            lte(humanDailyDevices.day, range.to),
          ),
        )
        .groupBy(humanDailyDevices.device, humanDailyDevices.browser, humanDailyDevices.os)
        .orderBy(desc(pageviewsDevices)),
      db
        .select({
          day: agentDay,
          agents: sql<number>`count(*)::int`,
        })
        .from(agentEvents)
        .where(
          and(
            eq(agentEvents.siteId, siteId),
            eq(agentEvents.type, "pageview"),
            gte(agentEvents.ts, start),
            lt(agentEvents.ts, end),
          ),
        )
        .groupBy(agentDay),
      db
        .select({ agents: sql<number>`count(*)::int` })
        .from(agentEvents)
        .where(
          and(
            eq(agentEvents.siteId, siteId),
            eq(agentEvents.type, "pageview"),
            gte(agentEvents.ts, prevStart),
            lt(agentEvents.ts, start),
          ),
        ),
      db.execute<{ seen: boolean }>(sql`SELECT EXISTS (SELECT 1 FROM human_pageviews WHERE site_id = ${siteId}) AS seen`),
    ]);

  const humansByDay = new Map(currentRows.map((row) => [row.day, row.pageviews]));
  const agentsByDay = new Map(agentRows.map((row) => [row.day, row.agents]));
  const days: HumanPanel["days"] = [];
  for (let day = range.from; day <= range.to; day = addUtcDays(day, 1)) {
    days.push({ day, humans: humansByDay.get(day) ?? 0, agents: agentsByDay.get(day) ?? 0 });
  }

  const countries = countryRows
    .map((row) => ({ label: row.country ?? "Unknown", pageviews: row.pageviews }))
    .sort((a, b) => b.pageviews - a.pageviews || a.label.localeCompare(b.label))
    .slice(0, LIST_LIMIT);
  const devices = [...deviceRows]
    .sort(
      (a, b) =>
        b.pageviews - a.pageviews ||
        a.device.localeCompare(b.device) ||
        a.browser.localeCompare(b.browser) ||
        a.os.localeCompare(b.os),
    )
    .slice(0, LIST_LIMIT);

  return {
    summary: sumDaily(currentRows),
    previous: sumDaily(previousRows),
    previousAgents: previousAgentRows[0]?.agents ?? 0,
    days,
    pages: topLabeled(
      pageRows.map((row) => ({
        label: row.isOther ? "Other" : (row.path ?? ""),
        pageviews: row.pageviews,
        isOther: row.isOther,
      })),
    ),
    sources: topLabeled(
      sourceRows.map((row) => ({
        label: sourceLabel(row.isOther, row.referrerHost, row.utmSource),
        pageviews: row.pageviews,
        isOther: row.isOther,
      })),
    ),
    countries,
    devices,
    seen: seenResult.rows[0]?.seen ?? false,
  };
}
