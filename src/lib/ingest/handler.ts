// src/lib/ingest/handler.ts
import type { Db } from "@/db";
import { ensureHumanPartitions } from "@/db/partitions";
import type { AsnLookup } from "@/lib/agent-detect/asn";
import { identifyAgent } from "@/lib/agent-detect/classify";
import type { RangeIndex } from "@/lib/agent-detect/ranges";
import { cleanHost, cleanPath, cleanUtm } from "@/lib/human/page";
import { applyHumanLeave, insertHumanPageview } from "@/lib/human/store";
import { parseUserAgent } from "@/lib/human/ua";
import { originMatchesDomain } from "@/lib/sites/domain";
import { clientIp, rateLimitKey } from "./client-ip";
import { enrichServerBatch, enrichSnippetBatch, type EnrichContext, type SiteContext } from "./enrich";
import type { RateLimiter } from "./rate-limit";
import { collectBodySchema, MAX_BODY_BYTES, type CollectBody } from "./schema";
import { bumpAiReferral, insertEvents } from "./store";
import { utcDay, visitId } from "./visit";

export type IngestDeps = {
  db: Db;
  config: { threshold: number; aiReferrals: boolean; humanAnalytics: boolean };
  sitesByPublicKey: (key: string) => Promise<SiteContext | null>;
  sitesBySecretKey: (key: string) => Promise<SiteContext | null>;
  // A cached known site for a secret key, without a DB load (see createSiteCache's peek).
  peekSecretKey?: (key: string) => SiteContext | undefined;
  ranges: () => Promise<RangeIndex>;
  asn: () => AsnLookup;
  salt: (now: Date) => Promise<string>;
  limiter: RateLimiter;
  // Checked before any key lookup, so unauthenticated floods never reach the database.
  ipLimiter?: RateLimiter;
  ensurePartitions: (now: Date) => Promise<void>;
  now: () => Date;
};

// Each distinct landing path is its own ai_referrals row, so its length bounds row size.
const MAX_LANDING_PATH = 512;

function reply(status: number, body: unknown, origin: string | null = null): Response {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (origin) {
    headers["access-control-allow-origin"] = origin;
    headers.vary = "Origin";
  }
  return new Response(JSON.stringify(body), { status, headers });
}

// Stops reading once the body passes the limit, so an oversized upload is never buffered whole.
async function readBody(req: Request, max: number): Promise<string | null> {
  const declared = Number(req.headers.get("content-length"));
  if (declared > max) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function enrichContext(site: SiteContext, deps: IngestDeps, now: Date): Promise<EnrichContext> {
  const [ranges, salt] = await Promise.all([deps.ranges(), deps.salt(now)]);
  return { site, ranges, asn: deps.asn(), salt, now };
}

async function readJson(req: Request): Promise<{ body: CollectBody } | { error: Response }> {
  const text = await readBody(req, MAX_BODY_BYTES);
  if (text === null) return { error: reply(400, { error: "too_large" }) };
  try {
    const parsed = collectBodySchema.safeParse(JSON.parse(text));
    return parsed.success ? { body: parsed.data } : { error: reply(400, { error: "invalid" }) };
  } catch {
    return { error: reply(400, { error: "invalid_json" }) };
  }
}

// Server collectors (Workers, WordPress hosts) share egress IPs with strangers, so a known
// secret key is authenticated from the header first and only spends its own site's bucket.
// Anything else spends a per-IP token before any key lookup, keeping floods off the database.
async function handleServer(req: Request, key: string, ipAllowed: () => boolean, deps: IngestDeps): Promise<Response> {
  let site: SiteContext | null | undefined = deps.peekSecretKey?.(key);
  if (!site) {
    if (!ipAllowed()) return reply(429, { error: "rate_limited" });
    site = await deps.sitesBySecretKey(key);
  }
  if (!site) return reply(401, { error: "unknown_key" });
  if (!deps.limiter.take(`${site.id}:sk`)) return reply(429, { error: "rate_limited" });
  const read = await readJson(req);
  if ("error" in read) return read.error;
  if (read.body.kind !== "server") return reply(400, { error: "invalid" });
  const now = deps.now();
  const rows = enrichServerBatch(read.body, await enrichContext(site, deps, now));
  await deps.ensurePartitions(now);
  await insertEvents(deps.db, rows);
  return reply(202, { accepted: rows.length });
}

export async function handleCollect(req: Request, deps: IngestDeps): Promise<Response> {
  const ipKey = rateLimitKey(clientIp(req.headers));
  const ipAllowed = () => !ipKey || !deps.ipLimiter || deps.ipLimiter.take(ipKey);

  const auth = req.headers.get("authorization") ?? "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (bearer.startsWith("sk_")) return handleServer(req, bearer, ipAllowed, deps);

  if (!ipAllowed()) return reply(429, { error: "rate_limited" });
  const read = await readJson(req);
  if ("error" in read) return read.error;
  const body = read.body;
  const now = deps.now();

  // Server batches without a secret-key Bearer token.
  if (body.kind === "server") return reply(401, { error: "unknown_key" });

  const origin = req.headers.get("origin");
  const site = body.key.startsWith("pk_") ? await deps.sitesByPublicKey(body.key) : null;
  if (!site) return reply(401, { error: "unknown_key" });
  if (!originMatchesDomain(origin, site.domain)) return reply(403, { error: "origin_mismatch" });
  // The public key is in every page's HTML, so its bucket must not starve the secret-key path.
  if (!deps.limiter.take(`${site.id}:pk`)) return reply(429, { error: "rate_limited" }, origin);

  if (body.kind === "ai_referral") {
    // Anonymous count only: no IP, no visit ID, no fingerprint.
    if (!deps.config.aiReferrals) return reply(202, { accepted: 0 }, origin);
    await bumpAiReferral(deps.db, {
      teamId: site.teamId,
      siteId: site.id,
      day: utcDay(now),
      source: body.source,
      landingPath: (body.path.split(/[?#]/)[0] || "/").slice(0, MAX_LANDING_PATH),
    });
    return reply(202, { accepted: 1 }, origin);
  }

  if (body.kind === "human_pageview" || body.kind === "human_leave") {
    if (!deps.config.humanAnalytics || !site.humanAnalytics) return reply(202, { accepted: 0 }, origin);
    if (body.kind === "human_leave") {
      await applyHumanLeave(deps.db, {
        siteId: site.id,
        viewId: body.viewId,
        engagedSeconds: body.engagedSeconds,
        verdict: body.verdict,
      });
      return reply(202, { accepted: 1 }, origin);
    }
    const ip = clientIp(req.headers);
    const userAgent = req.headers.get("user-agent") ?? "";
    const ranges = await deps.ranges();
    if (identifyAgent(userAgent) || (ip !== null && ranges.containsAny(ip))) return reply(202, { accepted: 0 }, origin);
    const salt = await deps.salt(now);
    const family = parseUserAgent(userAgent);
    const country = ip ? (deps.asn()(ip)?.country ?? null) : null;
    await ensureHumanPartitions(deps.db, now);
    await insertHumanPageview(deps.db, {
      teamId: site.teamId,
      siteId: site.id,
      ts: now,
      viewId: body.viewId,
      visitorHash: visitId(salt, site.id, ip ?? "", userAgent),
      path: cleanPath(body.path),
      referrerHost: cleanHost(body.referrerHost),
      utmSource: cleanUtm(body.utmSource),
      utmMedium: cleanUtm(body.utmMedium),
      utmCampaign: cleanUtm(body.utmCampaign),
      country,
      ...family,
    });
    return reply(202, { accepted: 1 }, origin);
  }

  // A cached old snippet could send with a lower threshold than the server's.
  if (body.score < deps.config.threshold) return reply(202, { accepted: 0 }, origin);

  const rows = enrichSnippetBatch(
    body,
    { ip: clientIp(req.headers), userAgent: req.headers.get("user-agent") ?? "" },
    await enrichContext(site, deps, now),
  );
  await deps.ensurePartitions(now);
  await insertEvents(deps.db, rows);
  return reply(202, { accepted: rows.length }, origin);
}

export function handleCollectOptions(req: Request): Response {
  const origin = req.headers.get("origin");
  return new Response(null, {
    status: 204,
    headers: {
      ...(origin ? { "access-control-allow-origin": origin, vary: "Origin" } : {}),
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "content-type",
      "access-control-max-age": "86400",
    },
  });
}
