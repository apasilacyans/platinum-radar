// src/lib/ingest/rate-limit.ts
// In-memory token buckets. Each app process has its own buckets.
export type RateLimiter = { take(key: string): boolean };

// Keys can be attacker-chosen (client IPs, emails), so the map is an LRU capped at maxKeys.
// An evicted bucket comes back full, which only matters for keys idle long enough to be oldest.
export function createRateLimiter(opts: {
  ratePerSec: number;
  burst: number;
  maxKeys?: number;
  now?: () => number;
}): RateLimiter & { available(key: string): boolean; size(): number } {
  const now = opts.now ?? Date.now;
  const maxKeys = opts.maxKeys ?? 100_000;
  const buckets = new Map<string, { tokens: number; at: number }>();
  const tokens = (key: string, t: number) => {
    const b = buckets.get(key);
    return b ? Math.min(opts.burst, b.tokens + ((t - b.at) / 1000) * opts.ratePerSec) : opts.burst;
  };
  return {
    take(key) {
      const t = now();
      const b = { tokens: tokens(key, t), at: t };
      buckets.delete(key);
      buckets.set(key, b);
      if (buckets.size > maxKeys) buckets.delete(buckets.keys().next().value!);
      if (b.tokens < 1) return false;
      b.tokens -= 1;
      return true;
    },
    // Whether a token is there, without spending it.
    available: (key) => tokens(key, now()) >= 1,
    size: () => buckets.size,
  };
}
