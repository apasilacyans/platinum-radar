// src/lib/email/weekly.ts
import { and, eq, gte, isNull, lte, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { dailyAgentStats } from "@/db/agent-stats";
import { aiReferrals, sites, users } from "@/db/schema";
import { createShareLink } from "@/lib/share/links";

const DAY_MS = 86_400_000;
const LINK_DAYS = 14;
const TOP = 5;

export type Mail = { to: string[]; subject: string; text: string };

export type WeeklyReport = {
  domain: string;
  from: string;
  to: string;
  visits: number;
  previousVisits: number;
  agents: { agent: string; visits: number }[];
  newcomers: string[];
  spoofed: number;
  pages: { path: string; pageviews: number }[];
  robotsViolations: number;
  referrals: { source: string; count: number }[];
  shareUrl: string;
};

// The closed week ends yesterday, so a Monday 08:00 run covers the seven days
// through Sunday, compared with the seven days before that.
export function reportWindow(now: Date): { from: string; to: string; prevFrom: string; prevTo: string } {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1));
  const start = new Date(end.getTime() - 6 * DAY_MS);
  const prevEnd = new Date(start.getTime() - DAY_MS);
  const prevStart = new Date(prevEnd.getTime() - 6 * DAY_MS);
  const day = (date: Date) => date.toISOString().slice(0, 10);
  return { from: day(start), to: day(end), prevFrom: day(prevStart), prevTo: day(prevEnd) };
}

function signed(n: number): string {
  return n > 0 ? `+${n}` : String(n);
}

export function renderWeeklyEmail(report: WeeklyReport): { subject: string; text: string } {
  const delta = report.visits - report.previousVisits;
  const change =
    report.previousVisits === 0
      ? `${signed(delta)} versus last week`
      : `${signed(delta)} (${signed(Math.round((delta / report.previousVisits) * 100))}%) versus last week`;
  const agents = report.agents.map((row) => `${row.agent}: ${row.visits}`).join("\n") || "none";
  const pages = report.pages.map((row) => `${row.path}: ${row.pageviews}`).join("\n") || "none";
  const referrals = report.referrals.map((row) => `${row.source}: ${row.count}`).join("\n") || "none";
  const newcomers = report.newcomers.join(", ") || "none";
  const text = [
    `${report.domain}`,
    `${report.from} to ${report.to}`,
    ``,
    `Visits: ${report.visits} (${change})`,
    ``,
    `Top agents`,
    agents,
    ``,
    `New agents: ${newcomers}`,
    `Spoofed visits: ${report.spoofed}`,
    `Robots violations: ${report.robotsViolations}`,
    ``,
    `Top pages`,
    pages,
    ``,
    `AI referrals`,
    referrals,
    ``,
    report.shareUrl,
  ].join("\n");
  return { subject: `${report.domain}: ${report.visits} agent visits this week`, text };
}

function num(value: unknown): number {
  return Number(value ?? 0);
}

async function visitsBetween(db: Db, siteId: string, from: string, to: string): Promise<number> {
  const t = dailyAgentStats;
  const [row] = await db
    .select({ n: sql<string>`coalesce(sum(${t.visits}), 0)` })
    .from(t)
    .where(and(eq(t.siteId, siteId), isNull(t.path), gte(t.day, from), lte(t.day, to)));
  return num(row?.n);
}

async function buildReport(db: Db, siteId: string, domain: string, shareUrl: string, now: Date): Promise<WeeklyReport> {
  const window = reportWindow(now);
  const t = dailyAgentStats;
  const inWeek = and(eq(t.siteId, siteId), isNull(t.path), gte(t.day, window.from), lte(t.day, window.to));
  const agents = await db
    .select({ agent: t.agent, visits: sql<string>`coalesce(sum(${t.visits}), 0)` })
    .from(t)
    .where(inWeek)
    .groupBy(t.agent)
    .orderBy(sql`sum(${t.visits}) desc`)
    .limit(TOP);
  const firstSeen = await db
    .select({ agent: t.agent, first: sql<string>`min(${t.day})` })
    .from(t)
    .where(and(eq(t.siteId, siteId), isNull(t.path)))
    .groupBy(t.agent);
  const newcomers = firstSeen
    .filter((row) => {
      const first = String(row.first).slice(0, 10);
      return first >= window.from && first <= window.to;
    })
    .map((row) => row.agent)
    .sort();
  const [spoofed] = await db
    .select({ n: sql<string>`coalesce(sum(${t.visits}), 0)` })
    .from(t)
    .where(and(inWeek, eq(t.verification, "spoofed")));
  const [robots] = await db
    .select({ n: sql<string>`coalesce(sum(${t.robotsViolations}), 0)` })
    .from(t)
    .where(inWeek);
  const pages = await db
    .select({ path: t.path, pageviews: sql<string>`coalesce(sum(${t.pageviews}), 0)` })
    .from(t)
    .where(and(eq(t.siteId, siteId), sql`${t.path} IS NOT NULL`, gte(t.day, window.from), lte(t.day, window.to)))
    .groupBy(t.path)
    .orderBy(sql`sum(${t.pageviews}) desc`)
    .limit(TOP);
  const referrals = await db
    .select({ source: aiReferrals.source, count: sql<string>`coalesce(sum(${aiReferrals.count}), 0)` })
    .from(aiReferrals)
    .where(and(eq(aiReferrals.siteId, siteId), gte(aiReferrals.day, window.from), lte(aiReferrals.day, window.to)))
    .groupBy(aiReferrals.source)
    .orderBy(sql`sum(${aiReferrals.count}) desc`);
  return {
    domain,
    from: window.from,
    to: window.to,
    visits: await visitsBetween(db, siteId, window.from, window.to),
    previousVisits: await visitsBetween(db, siteId, window.prevFrom, window.prevTo),
    agents: agents.map((row) => ({ agent: row.agent, visits: num(row.visits) })),
    newcomers,
    spoofed: num(spoofed?.n),
    pages: pages.map((row) => ({ path: row.path ?? "", pageviews: num(row.pageviews) })),
    robotsViolations: num(robots?.n),
    referrals: referrals.map((row) => ({ source: row.source, count: num(row.count) })),
    shareUrl,
  };
}

function addresses(ownerEmails: string[], extra: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [...ownerEmails, ...extra]) {
    const email = raw.trim().toLowerCase();
    if (!email || seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

// `sender` is null when neither SMTP nor Resend is configured. No links are created then.
// One site's failure is logged and the next site still runs.
export async function sendWeeklyReports(
  db: Db,
  now: Date,
  opts: { appUrl: string; sender: ((mail: Mail) => Promise<void>) | null },
): Promise<void> {
  if (!opts.sender) {
    console.error("weekly email skipped: no mail transport");
    return;
  }
  const rows = await db
    .select({
      siteId: sites.id,
      teamId: sites.teamId,
      domain: sites.domain,
      extra: sites.reportRecipients,
    })
    .from(sites);
  for (const site of rows) {
    try {
      const owners = await db.select({ email: users.email }).from(users).where(eq(users.teamId, site.teamId));
      const to = addresses(
        owners.map((row) => row.email),
        site.extra,
      );
      if (to.length === 0) continue;
      const link = await createShareLink(
        db,
        site.teamId,
        site.siteId,
        opts.appUrl,
        new Date(now.getTime() + LINK_DAYS * DAY_MS),
      );
      const report = await buildReport(db, site.siteId, site.domain, link.url, now);
      const rendered = renderWeeklyEmail(report);
      await opts.sender({ to, subject: rendered.subject, text: rendered.text });
    } catch (err) {
      console.error(`weekly email failed for ${site.domain}`, err);
    }
  }
}
