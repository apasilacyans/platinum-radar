// src/lib/agent-detect/hosting.ts
// Full IPs are stored only for data-centre networks. A home or mobile IP can
// belong to a person (for example Claude in Chrome running on their laptop),
// so it is cut to /24 or /48 before it is written.
import type { AsnInfo } from "./asn";
import { normalizeIp, truncateIp } from "./ip";

export const HOSTING_ASNS = new Set<number>([
  16509, 14618, // Amazon
  15169, 396982, 19527, // Google
  8075, 8068, // Microsoft
  13335, // Cloudflare
  24940, 213230, // Hetzner
  16276, // OVH
  14061, // DigitalOcean
  63949, // Akamai / Linode
  31898, // Oracle
  45102, // Alibaba
  132203, // Tencent
  20473, // Vultr
  51167, // Contabo
  12876, // Scaleway
  60781, // LeaseWeb
  9009, // M247
  36352, // ColoCrossing
]);

const HOSTING_ORG = /\b(hosting|datacenter|data center|data-center|cloud|servers?|colo|colocation|vps)\b/i;

export function isHostingNetwork(info: AsnInfo | null): boolean {
  if (!info) return false;
  return HOSTING_ASNS.has(info.asn) || HOSTING_ORG.test(info.org);
}

export function storableIp(ip: string, keepFull: boolean): string | null {
  return keepFull ? normalizeIp(ip) : truncateIp(ip);
}
