// src/lib/ingest/enrich.ts
import type { agentEvents } from "@/db/events";
import type { AsnLookup } from "@/lib/agent-detect/asn";
import { identifyAgent, productToken } from "@/lib/agent-detect/classify";
import { isHostingNetwork, storableIp } from "@/lib/agent-detect/hosting";
import { normalizeIp } from "@/lib/agent-detect/ip";
import { isLlmsPath } from "@/lib/agent-detect/llms";
import type { RangeIndex } from "@/lib/agent-detect/ranges";
import { isAllowed, type RobotsGroup } from "@/lib/agent-detect/robots";
import { verifyServerHit } from "@/lib/agent-detect/verify";
import type { ServerBatch, SnippetBatch } from "./schema";
import { visitId } from "./visit";

export type EventRow = typeof agentEvents.$inferInsert;

export type SiteContext = {
  id: string;
  teamId: string;
  domain: string;
  robots: RobotsGroup[] | null;
  llmsPaths: string[];
};

export type EnrichContext = { site: SiteContext; ranges: RangeIndex; asn: AsnLookup; salt: string; now: Date };

const STRIPPED_HEADERS = new Set(["cookie", "authorization", "proxy-authorization", "set-cookie"]);
const HOUR_MS = 3_600_000;
const FUTURE_MS = 300_000;

export function clampTs(t: number, now: Date): Date {
  const n = now.getTime();
  return t >= n - HOUR_MS && t <= n + FUTURE_MS ? new Date(t) : new Date(n);
}

function networkFields(ip: string | null, inVendorRange: boolean, asn: AsnLookup) {
  if (!ip) return { ip: null, asn: null, asOrg: null, country: null };
  const info = asn(ip);
  return {
    ip: storableIp(ip, inVendorRange || isHostingNetwork(info)),
    asn: info?.asn ?? null,
    asOrg: info?.org ?? null,
    country: info?.country ?? null,
  };
}

export function enrichSnippetBatch(
  batch: SnippetBatch,
  req: { ip: string | null; userAgent: string },
  ctx: EnrichContext,
): EventRow[] {
  const def = identifyAgent(req.userAgent);
  const ip = normalizeIp(req.ip);
  const net = networkFields(ip, false, ctx.asn);
  const vid = visitId(ctx.salt, ctx.site.id, ip ?? "", req.userAgent);
  const agent = def?.name ?? batch.agentHint ?? "Unknown browser agent";

  return batch.events.map((e, i) => ({
    teamId: ctx.site.teamId,
    siteId: ctx.site.id,
    ts: clampTs(e.t, ctx.now),
    source: "snippet",
    visitId: vid,
    agent,
    category: "browser_agent",
    verification: "likely",
    score: Math.round(batch.score),
    type: e.type,
    path: e.path,
    ...net,
    robotsAllowed: def ? isAllowed(ctx.site.robots, def.robotsToken, e.path) : null,
    isLlms: isLlmsPath(e.path, ctx.site.llmsPaths),
    raw: {
      data: e.data,
      userAgent: req.userAgent,
      ...(i === 0 && batch.fingerprint ? { fingerprint: batch.fingerprint } : {}),
      ...(i === 0 && batch.signals ? { signals: batch.signals } : {}),
    },
  }));
}

export function enrichServerBatch(batch: ServerBatch, ctx: EnrichContext): EventRow[] {
  return batch.hits.map((h) => {
    const headers = Object.fromEntries(
      Object.entries(h.headers)
        .map(([k, v]) => [k.toLowerCase(), v] as const)
        .filter(([k]) => !STRIPPED_HEADERS.has(k)),
    );
    const ua = headers["user-agent"] ?? "";
    const def = identifyAgent(ua);
    const ip = normalizeIp(h.ip);
    const verification = verifyServerHit(def, ip, ctx.ranges);
    const inVendorRange = verification === "verified" || (ip !== null && ctx.ranges.containsAny(ip));

    return {
      teamId: ctx.site.teamId,
      siteId: ctx.site.id,
      ts: clampTs(h.t, ctx.now),
      source: batch.source,
      visitId: visitId(ctx.salt, ctx.site.id, ip ?? "", ua),
      agent: def?.name ?? productToken(ua),
      category: def?.category ?? "unidentified_automation",
      verification,
      score: null,
      type: "request",
      path: h.path,
      ...networkFields(ip, inVendorRange, ctx.asn),
      robotsAllowed: def ? isAllowed(ctx.site.robots, def.robotsToken, h.path) : null,
      isLlms: isLlmsPath(h.path, ctx.site.llmsPaths),
      raw: { method: h.method, headers, status: h.status, bytes: h.bytes, ttfbMs: h.ttfbMs, cf: h.cf },
    };
  });
}
