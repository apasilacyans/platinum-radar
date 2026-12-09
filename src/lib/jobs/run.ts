// src/lib/jobs/run.ts
import type { Pool } from "pg";
import type { Db } from "@/db";
import { finalizeAgentYesterday, rebuildAgentDay } from "@/lib/dashboard/rebuild";
import { deliverMail, fromAddress } from "@/lib/email/send";
import { sendWeeklyReports } from "@/lib/email/weekly";
import { env } from "@/lib/env";
import { finalizeHumanYesterday, rebuildHumanDay } from "@/lib/human/rebuild";
import { refreshAllSiteFiles, refreshAsn, refreshVendorIps, rotateSalt } from "./maintenance";
import { ASN_LOCK, EMAIL_LOCK, IP_LIST_LOCK, SALT_LOCK, SITE_FILES_LOCK, withJobLock } from "./lock";

export type Retain = (database: Db, pool: Pool, now: Date) => Promise<void>;

export type JobContext = {
  database: Db;
  pool: Pool;
  now: Date;
  dataDir: string;
  retain: Retain;
  refreshRanges?: (database: Db) => Promise<{ updated: string[]; failed: string[] }>;
};

// A throw from one job is logged. The remaining jobs in this wake still run,
// and the caller arms the next slot either way.
export async function runIsolated(ids: string[], run: (id: string) => Promise<void>): Promise<void> {
  for (const id of ids) {
    try {
      await run(id);
    } catch (err) {
      console.error(`job ${id} failed`, err);
    }
  }
}

async function locked(ctx: JobContext, key: number, id: string, body: () => Promise<void>): Promise<void> {
  const result = await withJobLock(ctx.pool, key, async () => {
    await body();
  });
  if (result === "busy") console.error(`job ${id} skipped: lock busy`);
}

export async function runJob(id: string, ctx: JobContext): Promise<void> {
  const { database, pool, now } = ctx;
  const day = now.toISOString().slice(0, 10);
  switch (id) {
    case "human-hourly":
      await rebuildHumanDay(database, pool, day);
      return;
    case "agent-hourly":
      await rebuildAgentDay(database, pool, day);
      return;
    case "human-daily":
      await finalizeHumanYesterday(database, pool, now);
      return;
    case "agent-daily":
      await finalizeAgentYesterday(database, pool, now);
      return;
    case "retention":
      await ctx.retain(database, pool, now);
      return;
    case "salt":
      await locked(ctx, SALT_LOCK, id, () => rotateSalt(database, now));
      return;
    case "ip-lists":
      await locked(ctx, IP_LIST_LOCK, id, async () => {
        if (ctx.refreshRanges) {
          const result = await ctx.refreshRanges(database);
          if (result.failed.length > 0) console.error("vendor IP refresh failed", result.failed.join(", "));
          return;
        }
        await refreshVendorIps(database);
      });
      return;
    case "site-files":
      await locked(ctx, SITE_FILES_LOCK, id, () => refreshAllSiteFiles(database, now));
      return;
    case "asn":
      await locked(ctx, ASN_LOCK, id, () => refreshAsn(ctx.dataDir));
      return;
    case "email": {
      const settings = env();
      const sender =
        settings.RESEND_API_KEY || settings.SMTP_URL
          ? (mail: { to: string[]; subject: string; text: string }) =>
              deliverMail(mail, {
                smtpUrl: settings.SMTP_URL,
                resendKey: settings.RESEND_API_KEY,
                from: fromAddress(settings.APP_URL),
              }).then((result) => {
                if (result === "skipped") throw new Error("weekly email skipped: no mail transport");
              })
          : null;
      await locked(ctx, EMAIL_LOCK, id, () => sendWeeklyReports(database, now, { appUrl: settings.APP_URL, sender }));
      return;
    }
    default:
      throw new Error(`unknown job ${id}`);
  }
}

export function runJobs(ids: string[], ctx: JobContext): Promise<void> {
  return runIsolated(ids, (id) => runJob(id, ctx));
}
