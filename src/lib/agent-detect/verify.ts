// src/lib/agent-detect/verify.ts
import type { Verification } from "@/db/events";
import { parseIp } from "./ip";
import type { RangeIndex } from "./ranges";
import type { AgentDef } from "./registry";

// Snippet events are always "likely" and never pass through here.
export function verifyServerHit(def: AgentDef | null, ip: string | null, ranges: RangeIndex): Verification {
  if (!def || !ranges.has(def.name)) return "unverified";
  if (!ip || !parseIp(ip)) return "unverified";
  return ranges.contains(def.name, ip) ? "verified" : "spoofed";
}
