// src/lib/ingest/deps.ts
import { db } from "@/db";
import { createPartitionGuard } from "@/db/partitions";
import { currentAsnLookup, rangeIndexCache, startAsnLoad } from "@/lib/agent-detect/runtime";
import { env } from "@/lib/env";
import { findSiteByPublicKey, findSiteBySecretKey } from "@/lib/sites/repo";
import type { IngestDeps } from "./handler";
import { createRateLimiter } from "./rate-limit";
import { createSiteCache } from "./site-cache";
import { createSaltCache, getDailySalt } from "./visit";

let deps: IngestDeps | undefined;

export function ingestDeps(): IngestDeps {
  if (deps) return deps;
  const database = db();
  const e = env();
  void startAsnLoad(e.DATA_DIR);
  const secretKeys = createSiteCache((k) => findSiteBySecretKey(database, k));
  deps = {
    db: database,
    config: { threshold: e.DETECTION_THRESHOLD, aiReferrals: e.AI_REFERRALS === "on", humanAnalytics: e.HUMAN_ANALYTICS === "on" },
    sitesByPublicKey: createSiteCache((k) => findSiteByPublicKey(database, k)),
    sitesBySecretKey: secretKeys,
    peekSecretKey: secretKeys.peek,
    ranges: rangeIndexCache(database),
    asn: currentAsnLookup,
    salt: createSaltCache((now) => getDailySalt(database, now)),
    limiter: createRateLimiter({ ratePerSec: 100, burst: 100 }),
    ipLimiter: createRateLimiter({ ratePerSec: 50, burst: 100, maxKeys: 50_000 }),
    ensurePartitions: createPartitionGuard(database),
    now: () => new Date(),
  };
  return deps;
}
