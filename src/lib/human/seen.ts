// src/lib/human/seen.ts
import { and, eq, gte } from "drizzle-orm";
import type { Db } from "@/db";
import { humanPageviews } from "@/db/human";

/** True when the site has at least one human page view at or after `since`. */
export async function hasHumanPageviewSince(db: Db, siteId: string, since: Date): Promise<boolean> {
  const rows = await db
    .select({ id: humanPageviews.id })
    .from(humanPageviews)
    .where(and(eq(humanPageviews.siteId, siteId), gte(humanPageviews.ts, since)))
    .limit(1);
  return rows.length > 0;
}
