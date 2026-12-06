// src/lib/agent-detect/ranges.ts
import ipaddr from "ipaddr.js";
import { parseIp, type ParsedIp } from "./ip";

type Cidr = [ParsedIp, number];

export type RangeIndex = {
  has(agent: string): boolean;
  contains(agent: string, ip: string): boolean;
  containsAny(ip: string): boolean;
};

function inCidr(ip: ParsedIp, [net, bits]: Cidr): boolean {
  if (ip.kind() !== net.kind()) return false;
  return ip.kind() === "ipv4"
    ? (ip as ipaddr.IPv4).match(net as ipaddr.IPv4, bits)
    : (ip as ipaddr.IPv6).match(net as ipaddr.IPv6, bits);
}

export function buildRangeIndex(rows: { agent: string; cidr: string }[]): RangeIndex {
  const byAgent = new Map<string, Cidr[]>();
  for (const r of rows) {
    let parsed: Cidr;
    try {
      parsed = ipaddr.parseCIDR(r.cidr);
    } catch {
      continue;
    }
    const list = byAgent.get(r.agent) ?? [];
    list.push(parsed);
    byAgent.set(r.agent, list);
  }
  const all = [...byAgent.values()].flat();
  return {
    has: (agent) => (byAgent.get(agent)?.length ?? 0) > 0,
    contains(agent, ip) {
      const p = parseIp(ip);
      return !!p && (byAgent.get(agent) ?? []).some((c) => inCidr(p, c));
    },
    containsAny(ip) {
      const p = parseIp(ip);
      return !!p && all.some((c) => inCidr(p, c));
    },
  };
}
