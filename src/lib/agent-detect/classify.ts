// src/lib/agent-detect/classify.ts
import { AGENTS, type AgentDef } from "./registry";

const SCRIPT_CLIENT =
  /^(python-requests|python-urllib|python-httpx|aiohttp|httpx|curl|wget|go-http-client|axios|node-fetch|undici|node$|got|okhttp|java\/|apache-httpclient|libwww-perl|scrapy|ruby|php)/i;

export function identifyAgent(userAgent: string | null | undefined): AgentDef | null {
  if (!userAgent) return null;
  return AGENTS.find((a) => a.pattern.test(userAgent)) ?? null;
}

export function productToken(userAgent: string | null | undefined): string {
  const ua = (userAgent ?? "").trim();
  if (!ua) return "(empty user agent)";
  return ua.split(/[\s/;(]/)[0].slice(0, 40) || "(unknown)";
}

export function isScriptClient(userAgent: string | null | undefined): boolean {
  const ua = (userAgent ?? "").trim();
  return ua === "" || SCRIPT_CLIENT.test(ua);
}
