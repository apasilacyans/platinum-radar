// src/lib/agent-detect/ip.ts
import ipaddr from "ipaddr.js";

export type ParsedIp = ipaddr.IPv4 | ipaddr.IPv6;

export function parseIp(input: string | null | undefined): ParsedIp | null {
  if (!input) return null;
  const s = input.trim().replace(/^\[|\]$/g, "");
  if (!ipaddr.IPv4.isValidFourPartDecimal(s) && !ipaddr.IPv6.isValid(s)) return null;
  return ipaddr.process(s);
}

export function normalizeIp(input: string | null | undefined): string | null {
  return parseIp(input)?.toString() ?? null;
}

export function truncateIp(ip: string): string | null {
  const p = parseIp(ip);
  if (!p) return null;
  if (p.kind() === "ipv4") {
    const [a, b, c] = (p as ipaddr.IPv4).octets;
    return `${a}.${b}.${c}.0/24`;
  }
  const [a, b, c] = (p as ipaddr.IPv6).parts;
  return `${new ipaddr.IPv6([a, b, c, 0, 0, 0, 0, 0]).toString()}/48`;
}
