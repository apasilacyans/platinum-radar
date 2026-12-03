// src/lib/ingest/handler.ts
import type { Db } from "@/db";
import type { AsnLookup } from "@/lib/agent-detect/asn";
import type { RangeIndex } from "@/lib/agent-detect/ranges";
import { originMatchesDomain } from "@/lib/sites/domain";
import { clientIp } from "./client-ip";
import { enrichServerBatch, enrichSnippetBatch, type EnrichContext, type SiteContext } from "./enrich";
import type { RateLimiter } from "./rate-limit";
import { collectBodySchema, MAX_BODY_BYTES, type CollectBody } from "./schema";
import { bumpAiReferral, insertEvents } from "./store";
import { utcDay } from "./visit";

export type IngestDeps = {
  db: Db;
  config: { threshold: number; aiReferrals: boolean };
  sitesByPublicKey: (key: string) => Promise<SiteContext | null>;
  sitesBySecretKey: (key: string) => Promise<SiteContext | null>;
  ranges: () => Promise<RangeIndex>;
  asn: () => AsnLookup;
  salt: (now: Date) => Promise<string>;
  limiter: RateLimiter;
  ensurePartitions: (now: Date) => Promise<void>;
  now: () => Date;
};

function reply(status: number, body: unknown, origin: string | null = null): Response {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (origin) {
    headers["access-control-allow-origin"] = origin;
    headers["access-control-allow-credentials"] = "true";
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

export async function handleCollect(req: Request, deps: IngestDeps): Promise<Response> {
  const text = await readBody(req, MAX_BODY_BYTES);
  if (text === null) return reply(400, { error: "too_large" });

  let body: CollectBody;
  try {
    const parsed = collectBodySchema.safeParse(JSON.parse(text));
    if (!parsed.success) return reply(400, { error: "invalid" });
    body = parsed.data;
  } catch {
    return reply(400, { error: "invalid_json" });
  }

  const now = deps.now();

  if (body.kind === "server") {
    const auth = req.headers.get("authorization") ?? "";
    const key = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    const site = key.startsWith("sk_") ? await deps.sitesBySecretKey(key) : null;
    if (!site) return reply(401, { error: "unknown_key" });
    if (!deps.limiter.take(site.id)) return reply(429, { error: "rate_limited" });
    const rows = enrichServerBatch(body, await enrichContext(site, deps, now));
    await deps.ensurePartitions(now);
    await insertEvents(deps.db, rows);
    return reply(202, { accepted: rows.length });
  }

  const origin = req.headers.get("origin");
  const site = await deps.sitesByPublicKey(body.key);
  if (!site) return reply(401, { error: "unknown_key" });
  if (!originMatchesDomain(origin, site.domain)) return reply(403, { error: "origin_mismatch" });
  if (!deps.limiter.take(site.id)) return reply(429, { error: "rate_limited" }, origin);

  if (body.kind === "ai_referral") {
    // Anonymous count only: no IP, no visit ID, no fingerprint.
    if (!deps.config.aiReferrals) return reply(202, { accepted: 0 }, origin);
    await bumpAiReferral(deps.db, {
      teamId: site.teamId,
      siteId: site.id,
      day: utcDay(now),
      source: body.source,
      landingPath: body.path.split(/[?#]/)[0] || "/",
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
      ...(origin ? { "access-control-allow-origin": origin, "access-control-allow-credentials": "true", vary: "Origin" } : {}),
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "content-type",
      "access-control-max-age": "86400",
    },
  });
}
