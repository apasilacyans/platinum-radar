// src/lib/ingest/client-ip.ts
// Radar runs behind Caddy, which sets X-Forwarded-For.
import ipaddr from "ipaddr.js";
import { normalizeIp, parseIp } from "@/lib/agent-detect/ip";

const BRACKETED = /^\[([^\]]+)\](?::\d{1,5})?$/;
const IPV4_WITH_PORT = /^(\d{1,3}(?:\.\d{1,3}){3}):\d{1,5}$/;

// Some proxies append the client port: `1.2.3.4:5678` or `[2001:db8::1]:443`.
function withoutPort(entry: string): string {
  const s = entry.trim();
  return BRACKETED.exec(s)?.[1] ?? IPV4_WITH_PORT.exec(s)?.[1] ?? s;
}

export function clientIp(headers: Headers): string | null {
  for (const entry of headers.get("x-forwarded-for")?.split(",") ?? []) {
    const ip = normalizeIp(withoutPort(entry));
    if (ip) return ip;
  }
  const real = headers.get("x-real-ip");
  return real ? normalizeIp(withoutPort(real)) : null;
}

// Any host with an IPv6 /64 (every VPS) can rotate through billions of addresses, so per-IP
// buckets key IPv6 by its /64. IPv4 (including IPv4-mapped IPv6) stays the full address.
export function rateLimitKey(ip: string | null): string | null {
  const p = parseIp(ip);
  if (!p) return null;
  if (p.kind() === "ipv4") return p.toString();
  const [a, b, c, d] = (p as ipaddr.IPv6).parts;
  return `${new ipaddr.IPv6([a, b, c, d, 0, 0, 0, 0]).toString()}/64`;
}
