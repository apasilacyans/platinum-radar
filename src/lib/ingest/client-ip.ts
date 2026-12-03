// src/lib/ingest/client-ip.ts
// Radar runs behind Caddy, which sets X-Forwarded-For.
import { normalizeIp } from "@/lib/agent-detect/ip";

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
