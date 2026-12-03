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
    humanAnalytics: row.humanAnalytics,
  };
}

type Entry<V> = { at: number; value: V };

export type SiteCache = ((key: string) => Promise<SiteContext | null>) & {
  peek(key: string): SiteContext | undefined;
};

// Map iteration follows insertion order, so re-inserting on a hit makes the first key the LRU.
function lru<V>(max: number) {
  const map = new Map<string, Entry<V>>();
  return {
    get(key: string): Entry<V> | undefined {
      const e = map.get(key);
      if (e) {
        map.delete(key);
        map.set(key, e);
      }
      return e;
    },
    set(key: string, e: Entry<V>) {
      map.delete(key);
      map.set(key, e);
      if (map.size > max) map.delete(map.keys().next().value!);
    },
    delete: (key: string) => map.delete(key),
  };
}

// Random well-formed keys are free to send, so unknown keys live in their own LRU with a short
// TTL: a key-rotation flood can neither evict real sites nor keep a new site unknown for long.
export function createSiteCache(
  load: (key: string) => Promise<SiteRow | null>,
  ttlMs = 60_000,
  now: () => number = Date.now,
  opts: { maxEntries?: number; negativeTtlMs?: number } = {},
): SiteCache {
  const maxEntries = opts.maxEntries ?? 10_000;
  const negativeTtlMs = opts.negativeTtlMs ?? 10_000;
  const known = lru<SiteContext>(maxEntries);
  const unknown = lru<null>(maxEntries);
  const inflight = new Map<string, Promise<SiteContext | null>>();

  const refresh = (key: string): Promise<SiteContext | null> => {
    const pending = inflight.get(key);
    if (pending) return pending;
    const p = load(key)
      .then((row) => {
        const value = row ? toSiteContext(row) : null;
        if (value) {
          known.set(key, { at: now(), value });
          unknown.delete(key);
        } else {
          unknown.set(key, { at: now(), value: null });
          known.delete(key);
        }
        return value;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  };

  const lookup = async (key: string) => {
    const t = now();
    const hit = known.get(key);
    if (hit && t - hit.at < ttlMs) return hit.value;
    const miss = unknown.get(key);
    if (miss && t - miss.at < negativeTtlMs) return null;
    return refresh(key);
  };

  // A known site without a DB round trip, so authenticated traffic can skip pre-auth limits.
  // A stale entry is still served while one background refresh runs, so a revoked key stops
  // working after that refresh rather than staying cached forever.
  const peek = (key: string): SiteContext | undefined => {
    const hit = known.get(key);
    if (!hit) return undefined;
    if (now() - hit.at >= ttlMs) void refresh(key).catch(() => {});
    return hit.value;
  };

  return Object.assign(lookup, { peek });
}
