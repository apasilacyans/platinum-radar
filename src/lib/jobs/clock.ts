// src/lib/jobs/clock.ts
// One clock for every repeating job. Startup still runs catch-up and retention
// once immediately; this module only answers "what is the next slot?".
// A slot that is exactly `now` is treated as already due, so the next wake is
// the following occurrence. The caller runs the ids it captured, then asks again.

export type ClockJob = {
  id: string;
  next(now: Date): Date;
};

export function nextUtcDaily(now: Date, hour: number, minute: number): Date {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour, minute, 0, 0));
  if (next.getTime() <= now.getTime()) next.setUTCDate(next.getUTCDate() + 1);
  return next;
}

export function nextHourMinute(now: Date, minute: number): Date {
  const next = new Date(now);
  next.setUTCMinutes(minute, 0, 0);
  if (next.getTime() <= now.getTime()) next.setUTCHours(next.getUTCHours() + 1);
  return next;
}

// weekday: 0 Sunday … 1 Monday, matching Date.getUTCDay.
export function nextWeekday(now: Date, weekday: number, hour: number, minute: number): Date {
  const candidate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour, minute, 0, 0));
  const delta = (weekday - candidate.getUTCDay() + 7) % 7;
  candidate.setUTCDate(candidate.getUTCDate() + delta);
  if (candidate.getTime() <= now.getTime()) candidate.setUTCDate(candidate.getUTCDate() + 7);
  return candidate;
}

export function nextWake(now: Date, jobs: ClockJob[]): { at: Date; ms: number; ids: string[] } {
  let soonest = Infinity;
  const at: number[] = [];
  for (const job of jobs) {
    const ms = job.next(now).getTime();
    at.push(ms);
    if (ms < soonest) soonest = ms;
  }
  const ids = jobs.filter((_, i) => at[i] === soonest).map((job) => job.id);
  return { at: new Date(soonest), ms: soonest - now.getTime(), ids };
}

// Sunday 04:00 is the weekly ASN slot. The original design says "weekly" and
// does not name a day; Sunday is before the Monday email and after the daily jobs.
export const RADAR_JOBS: ClockJob[] = [
  { id: "human-hourly", next: (now) => nextHourMinute(now, 5) },
  { id: "agent-hourly", next: (now) => nextHourMinute(now, 5) },
  { id: "salt", next: (now) => nextUtcDaily(now, 0, 0) },
  { id: "agent-daily", next: (now) => nextUtcDaily(now, 0, 15) },
  { id: "human-daily", next: (now) => nextUtcDaily(now, 0, 20) },
  { id: "retention", next: (now) => nextUtcDaily(now, 1, 0) },
  { id: "ip-lists", next: (now) => nextUtcDaily(now, 2, 0) },
  { id: "site-files", next: (now) => nextUtcDaily(now, 3, 0) },
  { id: "asn", next: (now) => nextWeekday(now, 0, 4, 0) },
  { id: "email", next: (now) => nextWeekday(now, 1, 8, 0) },
];
