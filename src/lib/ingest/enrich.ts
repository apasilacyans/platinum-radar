// src/lib/ingest/enrich.ts
import type { agentEvents } from "@/db/events";
import type { AsnLookup } from "@/lib/agent-detect/asn";
import { identifyAgent, productToken } from "@/lib/agent-detect/classify";
import { isHostingNetwork, storableIp } from "@/lib/agent-detect/hosting";
import { normalizeIp, truncateIp } from "@/lib/agent-detect/ip";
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
  humanAnalytics: boolean;
};

export type EnrichContext = { site: SiteContext; ranges: RangeIndex; asn: AsnLookup; salt: string; now: Date };

// Denylist: everything else about a bot request is kept. Forwarded-IP headers would leak the
// full client IP past the truncation rule; the rest carry credentials.
const STRIPPED_HEADERS = new Set([
  "cookie",
  "authorization",
  "proxy-authorization",
  "set-cookie",
  "x-amz-security-token",
  "x-forwarded-for",
  "x-real-ip",
  "forwarded",
  "cf-connecting-ip",
  "cf-connecting-ipv6",
  "true-client-ip",
  "x-client-ip",
  "x-cluster-client-ip",
  "fastly-client-ip",
  "x-original-forwarded-for",
  "x-envoy-external-address",
  "client-ip",
  "x-forwarded",
  "forwarded-for",
  "x-originating-ip",
  "x-remote-ip",
  "x-remote-addr",
  "x-azure-clientip",
  "x-azure-socketip",
  "do-connecting-ip",
  "fly-client-ip",
  "x-nf-client-connection-ip",
  "x-vercel-forwarded-for",
  "x-appengine-user-ip",
  "x-proxyuser-ip",
]);
// Name lists cannot be complete, so when the IP is truncated every IP literal in a stored value
// is truncated too: bare, bracketed, with a port, or inside Forwarded/Via-style lists.
const IP_CANDIDATE = /\[[0-9A-Fa-f:.]+\](?::\d+)?|[0-9A-Fa-f:.]{3,}/g;
const IPV4_ANYWHERE = /(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d./])/g;
const WITH_PORT = /^\[([0-9A-Fa-f:.]+)\](?::\d+)?$|^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/;
const MAX_CF_DEPTH = 4;
// Version strings such as `Chrome/120.0.0.0` are valid IPv4 literals; these never carry a client IP.
const VERSION_HEADER = /^(user-agent$|sec-ch-ua)/;
const CREDENTIAL_HEADER = /(^|-)(api-?key|auth|token|secret|session|csrf|xsrf|password)(-|$)/i;
const PRECISE_CF_FIELDS = ["city", "postalCode", "latitude", "longitude", "metroCode", "region", "regionCode", "timezone"];
const MAX_UA_CHARS = 1024;
const HOUR_MS = 3_600_000;
const FUTURE_MS = 300_000;

export function clampTs(t: number, now: Date): Date {
  const n = now.getTime();
  return t >= n - HOUR_MS && t <= n + FUTURE_MS ? new Date(t) : new Date(n);
}

function networkFields(ip: string | null, inVendorRange: boolean, asn: AsnLookup) {
  if (!ip) return { keepFull: false, fields: { ip: null, asn: null, asOrg: null, country: null } };
  const info = asn(ip);
  const keepFull = inVendorRange || isHostingNetwork(info);
  return {
    keepFull,
    fields: {
      ip: storableIp(ip, keepFull),
      asn: info?.asn ?? null,
      asOrg: info?.org ?? null,
      country: info?.country ?? null,
    },
  };
}

function truncateToken(token: string): string {
  const direct = truncateIp(token);
  if (direct) return direct;
  const m = WITH_PORT.exec(token);
  const inner = m && truncateIp(m[1] ?? m[2]);
  if (inner) return inner;
  const trimmed = token.replace(/[.:]+$/, "");
  const head = trimmed !== token && truncateIp(trimmed);
  return head ? head + token.slice(trimmed.length) : token;
}

// Zero-padded octets (`081.017.042.009`) fail the strict parser; read them as decimal.
const unpadded = (ip: string) => ip.split(".").map((n) => String(Number(n))).join(".");

export function scrubIps(value: string): string {
  return value
    .replace(IP_CANDIDATE, truncateToken)
    .replace(IPV4_ANYWHERE, (ip) => truncateIp(ip) ?? truncateIp(unpadded(ip)) ?? ip);
}

function scrubCfValue(value: unknown, depth: number): unknown {
  if (typeof value === "string") return scrubIps(value);
  if (depth >= MAX_CF_DEPTH || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => scrubCfValue(v, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrubCfValue(v, depth + 1)]));
}

function storableHeaders(raw: Record<string, string>, keepFull: boolean): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(raw)) {
    const k = name.toLowerCase();
    if (STRIPPED_HEADERS.has(k) || CREDENTIAL_HEADER.test(k)) continue;
    const v = k === "user-agent" ? value.slice(0, MAX_UA_CHARS) : value;
    headers[k] = keepFull || VERSION_HEADER.test(k) ? v : scrubIps(v);
  }
  return headers;
}

// Robots matching is tenant-controlled work on the shared event loop, so each batch gets one
// time budget; events after it is spent get an unknown (null) verdict.
const ROBOTS_BUDGET_MS = 25;

// A batch often repeats one agent on one path; evaluate robots once per (token, path).
function robotsMemo(robots: RobotsGroup[] | null) {
  const deadline = performance.now() + ROBOTS_BUDGET_MS;
  const seen = new Map<string, boolean | null>();
  return (token: string, path: string): boolean | null => {
    const key = `${token}\n${path}`;
    if (!seen.has(key)) seen.set(key, isAllowed(robots, token, path, deadline));
    return seen.get(key)!;
  };
}

function storableCf(cf: Record<string, unknown> | null, keepFull: boolean): Record<string, unknown> | null {
  if (!cf || keepFull) return cf;
  return Object.fromEntries(
    Object.entries(cf)
      .filter(([k]) => !PRECISE_CF_FIELDS.includes(k))
      .map(([k, v]) => [k, scrubCfValue(v, 1)]),
  );
}

export function enrichSnippetBatch(
  batch: SnippetBatch,
  req: { ip: string | null; userAgent: string },
  ctx: EnrichContext,
): EventRow[] {
  const def = identifyAgent(req.userAgent);
  const ip = normalizeIp(req.ip);
  const net = networkFields(ip, false, ctx.asn).fields;
  const vid = visitId(ctx.salt, ctx.site.id, ip ?? "", req.userAgent);
  const agent = def?.name ?? batch.agentHint ?? "Unknown browser agent";
  const robotsAllowed = robotsMemo(ctx.site.robots);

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
    robotsAllowed: def ? robotsAllowed(def.robotsToken, e.path) : null,
    isLlms: isLlmsPath(e.path, ctx.site.llmsPaths),
    raw: {
      data: e.data,
      userAgent: req.userAgent.slice(0, MAX_UA_CHARS),
      ...(i === 0 && batch.fingerprint ? { fingerprint: batch.fingerprint } : {}),
      ...(i === 0 && batch.signals ? { signals: batch.signals } : {}),
    },
  }));
}

export function enrichServerBatch(batch: ServerBatch, ctx: EnrichContext): EventRow[] {
  const robotsAllowed = robotsMemo(ctx.site.robots);
  return batch.hits.map((h) => {
    const ua = Object.entries(h.headers).find(([k]) => k.toLowerCase() === "user-agent")?.[1] ?? "";
    const def = identifyAgent(ua);
    const ip = normalizeIp(h.ip);
    const verification = verifyServerHit(def, ip, ctx.ranges);
    const inVendorRange = verification === "verified" || (ip !== null && ctx.ranges.containsAny(ip));
    const net = networkFields(ip, inVendorRange, ctx.asn);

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
      ...net.fields,
      robotsAllowed: def ? robotsAllowed(def.robotsToken, h.path) : null,
      isLlms: isLlmsPath(h.path, ctx.site.llmsPaths),
      raw: {
        method: h.method,
        headers: storableHeaders(h.headers, net.keepFull),
        status: h.status,
        bytes: h.bytes,
        ttfbMs: h.ttfbMs,
        cf: storableCf(h.cf, net.keepFull),
      },
    };
  });
}
