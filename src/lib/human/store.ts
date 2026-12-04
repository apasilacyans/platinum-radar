// src/lib/human/store.ts
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { humanPageviews } from "@/db/human";

export type HumanInsert = {
  teamId: string;
  siteId: string;
  ts: Date;
  viewId: string;
  visitorHash: string;
  path: string;
  referrerHost: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  country: string | null;
  device: string;
  browser: string;
  os: string;
};

export async function insertHumanPageview(db: Db, row: HumanInsert): Promise<"inserted" | "duplicate"> {
  const inserted = await db.execute(sql`
    INSERT INTO human_pageviews (
      team_id, site_id, ts, view_id, visitor_hash, path, referrer_host,
      utm_source, utm_medium, utm_campaign, country, device, browser, os
    )
    SELECT ${row.teamId}, ${row.siteId}, ${row.ts}, ${row.viewId}, ${row.visitorHash}, ${row.path},
      ${row.referrerHost}, ${row.utmSource}, ${row.utmMedium}, ${row.utmCampaign}, ${row.country},
      ${row.device}, ${row.browser}, ${row.os}
    WHERE NOT EXISTS (
      SELECT 1 FROM human_pageviews WHERE site_id = ${row.siteId} AND view_id = ${row.viewId}
    )
    RETURNING id
  `);
  return inserted.rows.length > 0 ? "inserted" : "duplicate";
}

export async function applyHumanLeave(
  db: Db,
  input: { siteId: string; viewId: string; engagedSeconds: number; verdict: "human" | "agent" },
): Promise<"updated" | "deleted" | "missing"> {
  const where = and(eq(humanPageviews.siteId, input.siteId), eq(humanPageviews.viewId, input.viewId));
  if (input.verdict === "agent") {
    const removed = await db.delete(humanPageviews).where(where).returning({ id: humanPageviews.id });
    return removed.length > 0 ? "deleted" : "missing";
  }
  const updated = await db
    .update(humanPageviews)
    .set({ engagedSeconds: input.engagedSeconds })
    .where(where)
    .returning({ id: humanPageviews.id });
  return updated.length > 0 ? "updated" : "missing";
}
