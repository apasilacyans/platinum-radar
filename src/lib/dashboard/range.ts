// src/lib/dashboard/range.ts
import { CATEGORIES, type Category, VERIFICATIONS, type Verification } from "@/db/events";
import { lastDays } from "@/lib/human/queries";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export type DashboardQuery = {
  from: string;
  to: string;
  agent: string | null;
  category: Category | null;
  verification: Verification | null;
  visit: string | null;
};

function addUtcDays(day: string, n: number): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date + n)).toISOString().slice(0, 10);
}

function utcToday(now: Date): string {
  return lastDays(now, 1).to;
}

function emptyToNull(value: string | null): string | null {
  return value === null || value === "" ? null : value;
}

function isCategory(value: string | null): value is Category {
  return value !== null && (CATEGORIES as readonly string[]).includes(value);
}

function isVerification(value: string | null): value is Verification {
  return value !== null && (VERIFICATIONS as readonly string[]).includes(value);
}

export function parseDashboardQuery(params: URLSearchParams, now: Date): DashboardQuery {
  const rawFrom = params.get("from");
  const rawTo = params.get("to");
  const valid = rawFrom !== null && rawTo !== null && DATE.test(rawFrom) && DATE.test(rawTo) && rawFrom <= rawTo;
  const fallback = lastDays(now, 7);
  const today = fallback.to;
  let from = valid ? rawFrom : fallback.from;
  let to = valid ? rawTo : fallback.to;
  if (from > today) from = today;
  if (to > today) to = today;

  const category = params.get("category");
  const verification = params.get("verification");
  return {
    from,
    to,
    agent: emptyToNull(params.get("agent")),
    category: isCategory(category) ? category : null,
    verification: isVerification(verification) ? verification : null,
    visit: emptyToNull(params.get("visit")),
  };
}

export function insideRetention(from: string, now: Date, retentionDays: number): boolean {
  return from >= addUtcDays(utcToday(now), -retentionDays);
}

export function dashboardHref(pathname: string, query: DashboardQuery): string {
  const params = new URLSearchParams();
  params.set("from", query.from);
  params.set("to", query.to);
  if (query.agent !== null) params.set("agent", query.agent);
  if (query.category !== null) params.set("category", query.category);
  if (query.verification !== null) params.set("verification", query.verification);
  if (query.visit !== null) params.set("visit", query.visit);
  return `${pathname}?${params.toString()}`;
}
