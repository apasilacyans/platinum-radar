// src/lib/jobs/maintenance.ts
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { sites } from "@/db/schema";
import { refreshIpRanges } from "@/lib/agent-detect/ip-lists";
import { reloadAsn } from "@/lib/agent-detect/runtime";
import { getDailySalt } from "@/lib/ingest/visit";
import { fetchSiteFiles } from "@/lib/sites/files";

export async function rotateSalt(db: Db, now: Date): Promise<void> {
  await getDailySalt(db, now);
}

export async function refreshVendorIps(db: Db): Promise<void> {
  const result = await refreshIpRanges(db);
  if (result.failed.length > 0) console.error("vendor IP refresh failed", result.failed.join(", "));
}

// One site's fetch failure is logged and the loop continues.
export async function refreshAllSiteFiles(db: Db, now: Date): Promise<void> {
  const rows = await db.select({ id: sites.id, domain: sites.domain }).from(sites);
  for (const site of rows) {
    try {
      const files = await fetchSiteFiles(site.domain, fetch, now);
      await db
        .update(sites)
        .set({ robotsTxt: files.robotsTxt, robotsFetchedAt: files.robotsFetchedAt, llmsPaths: files.llmsPaths })
        .where(eq(sites.id, site.id));
    } catch (err) {
      console.error(`site files failed for ${site.domain}`, err);
    }
  }
}

export function refreshAsn(dataDir: string): Promise<void> {
  return reloadAsn(dataDir);
}
