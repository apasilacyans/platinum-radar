// src/lib/ingest/site-cache.ts
import { parseRobots } from "@/lib/agent-detect/robots";
import type { SiteRow } from "@/lib/sites/repo";
import type { SiteContext } from "./enrich";

export function toSiteContext(row: SiteRow): SiteContext {
  return {
    id: row.id,
    teamId: row.teamId,
    domain: row.domain,
    robots: row.robotsTxt === null ? null : parseRobots(row.robotsTxt),
    llmsPaths: row.llmsPaths,
  };
}

export function createSiteCache(
  load: (key: string) => Promise<SiteRow | null>,
  ttlMs = 60_000,
  now: () => number = Date.now,
): (key: string) => Promise<SiteContext | null> {
  const cache = new Map<string, { at: number; value: SiteContext | null }>();
  return async (key) => {
    const hit = cache.get(key);
    if (hit && now() - hit.at < ttlMs) return hit.value;
    const row = await load(key);
    const value = row ? toSiteContext(row) : null;
    if (cache.size > 10_000) cache.clear();
    cache.set(key, { at: now(), value });
    return value;
  };
}
