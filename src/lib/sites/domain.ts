// src/lib/sites/domain.ts
import { parseIp } from "@/lib/agent-detect/ip";

const HOSTNAME = /^([a-z0-9-]+\.)+[a-z0-9-]{2,}$/;

export function normalizeDomain(input: string): string | null {
  const trimmed = input.trim().toLowerCase();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, "").replace(/\.$/, "");
  if (!host || parseIp(host)) return null;
  if (host !== "localhost" && !HOSTNAME.test(host)) return null;
  return host;
}

export function hostMatchesDomain(host: string, domain: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  return h === domain || h.endsWith(`.${domain}`);
}

export function originMatchesDomain(origin: string | null, domain: string): boolean {
  if (!origin) return false;
  try {
    return hostMatchesDomain(new URL(origin).hostname, domain);
  } catch {
    return false;
  }
}
