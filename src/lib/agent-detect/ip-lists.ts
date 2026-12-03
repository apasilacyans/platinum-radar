// src/lib/agent-detect/ip-lists.ts
import ipaddr from "ipaddr.js";
import { inArray } from "drizzle-orm";
import type { Db } from "@/db";
import { agentIpRanges } from "@/db/schema";
import { RADAR_USER_AGENT, type FetchLike } from "@/lib/http";
import { buildRangeIndex, type RangeIndex } from "./ranges";
import { AGENTS } from "./registry";

// A vendor range also decides whether the full IP is kept, so one bad list with a /0 would
// keep every visitor's full IP. No crawler fleet needs wider than these.
const MIN_PREFIX = { ipv4: 8, ipv6: 16 };

const narrowEnough = (cidr: string): boolean => {
  const [addr, bits] = ipaddr.parseCIDR(cidr);
  return bits >= MIN_PREFIX[addr.kind()];
};

export function parsePrefixList(json: unknown): string[] {
  const prefixes = (json as { prefixes?: unknown } | null)?.prefixes;
  if (!Array.isArray(prefixes)) throw new Error("not a prefix list");
  const out: string[] = [];
  for (const p of prefixes) {
    if (!p || typeof p !== "object") continue;
    const v = (p as Record<string, unknown>).ipv4Prefix ?? (p as Record<string, unknown>).ipv6Prefix;
    if (typeof v === "string" && ipaddr.isValidCIDR(v) && narrowEnough(v)) out.push(v);
  }
  return out;
}

export async function fetchAgentRanges(
  fetchImpl: FetchLike = fetch,
): Promise<{ rows: { agent: string; cidr: string }[]; failed: string[] }> {
  const byUrl = new Map<string, Promise<string[] | null>>();
  const load = (url: string) => {
    if (!byUrl.has(url)) {
      byUrl.set(
        url,
        (async () => {
          try {
            const res = await fetchImpl(url, {
              signal: AbortSignal.timeout(10_000),
              headers: { "user-agent": RADAR_USER_AGENT },
            });
            if (!res.ok) return null;
            const cidrs = parsePrefixList(await res.json());
            return cidrs.length > 0 ? cidrs : null;
          } catch {
            return null;
          }
        })(),
      );
    }
    return byUrl.get(url)!;
  };

  const rows: { agent: string; cidr: string }[] = [];
  const failed: string[] = [];
  for (const def of AGENTS) {
    if (def.ipListUrls.length === 0) continue;
    const lists = await Promise.all(def.ipListUrls.map(load));
    if (lists.some((l) => l === null)) {
      failed.push(def.name);
      continue;
    }
    for (const cidr of [...(lists.flat() as string[]), ...def.extraCidrs]) rows.push({ agent: def.name, cidr });
  }
  return { rows, failed };
}

// A failed list keeps that agent's previous rows.
export async function refreshIpRanges(
  db: Db,
  fetchImpl?: FetchLike,
): Promise<{ updated: string[]; failed: string[] }> {
  const { rows, failed } = await fetchAgentRanges(fetchImpl);
  const updated = [...new Set(rows.map((r) => r.agent))];
  if (updated.length > 0) {
    const fetchedAt = new Date();
    await db.transaction(async (tx) => {
      await tx.delete(agentIpRanges).where(inArray(agentIpRanges.agent, updated));
      await tx.insert(agentIpRanges).values(rows.map((r) => ({ ...r, fetchedAt })));
    });
  }
  return { updated, failed };
}

export async function loadRangeIndex(db: Db): Promise<RangeIndex> {
  const rows = await db.select({ agent: agentIpRanges.agent, cidr: agentIpRanges.cidr }).from(agentIpRanges);
  return buildRangeIndex(rows);
}
