// src/lib/sites/files.ts
import { lookup } from "node:dns/promises";
import { parseIp } from "@/lib/agent-detect/ip";
import { extractLlmsPaths } from "@/lib/agent-detect/llms";
import { RADAR_USER_AGENT, type FetchLike } from "@/lib/http";

export type SiteFiles = { robotsTxt: string | null; robotsFetchedAt: Date | null; llmsPaths: string[] };

export type ResolveHost = (host: string) => Promise<string[]>;

type Fetched = { ok: boolean; status: number; text: string } | null;

const MAX_REDIRECTS = 3;
const MAX_BYTES = 500_000;
// A declared body above this is refused outright (treated as a failed fetch)
// rather than partially read.
const MAX_DECLARED_BYTES = 5_000_000;

async function defaultResolve(host: string): Promise<string[]> {
  return (await lookup(host, { all: true })).map((a) => a.address);
}

// The domain is user-supplied, so every hop (including redirects) must resolve
// only to public unicast addresses; otherwise the server could be pointed at
// loopback, private networks or cloud metadata endpoints.
async function isPublicHost(hostname: string, resolveHost: ResolveHost): Promise<boolean> {
  const literal = parseIp(hostname);
  const addrs = literal ? [hostname] : await resolveHost(hostname);
  return addrs.length > 0 && addrs.every((a) => parseIp(a)?.range() === "unicast");
}

async function readCapped(body: ReadableStream<Uint8Array> | null): Promise<string> {
  if (!body) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < MAX_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      const take = value.subarray(0, MAX_BYTES - total);
      chunks.push(take);
      total += take.length;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  // stream: true drops a trailing partial UTF-8 sequence instead of emitting U+FFFD.
  return new TextDecoder().decode(Buffer.concat(chunks), { stream: true });
}

async function fetchFile(url: string, fetchImpl: FetchLike, resolveHost: ResolveHost): Promise<Fetched> {
  try {
    const signal = AbortSignal.timeout(6_000);
    let current = new URL(url);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!(await isPublicHost(current.hostname, resolveHost))) return null;
      const res = await fetchImpl(current.toString(), {
        signal,
        redirect: "manual",
        headers: { "user-agent": RADAR_USER_AGENT },
      });
      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel().catch(() => {});
        const location = res.headers.get("location");
        if (!location) return null;
        const next = new URL(location, current);
        if (next.protocol !== "http:" && next.protocol !== "https:") return null;
        current = next;
        continue;
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        return { ok: false, status: res.status, text: "" };
      }
      if (Number(res.headers.get("content-length")) > MAX_DECLARED_BYTES) {
        await res.body?.cancel().catch(() => {});
        return null;
      }
      return { ok: true, status: res.status, text: await readCapped(res.body) };
    }
    return null;
  } catch {
    return null;
  }
}

// Capped public GET returning the body text only for a 2xx answer. A refused (non-unicast)
// host, a failed fetch and a non-2xx status all give null.
export async function fetchPublicText(
  url: string,
  fetchImpl: FetchLike = fetch,
  resolveHost: ResolveHost = defaultResolve,
): Promise<string | null> {
  const res = await fetchFile(url, fetchImpl, resolveHost);
  return res?.ok ? res.text : null;
}

// robots.txt: 200 = rules, 4xx = no rules (allow all, stored as ""),
// 5xx, network failure, refused destination or too many redirects = unknown (null),
// so robots_allowed stays null.
export async function fetchSiteFiles(
  domain: string,
  fetchImpl: FetchLike = fetch,
  now = new Date(),
  resolveHost: ResolveHost = defaultResolve,
): Promise<SiteFiles> {
  const [robots, llms] = await Promise.all([
    fetchFile(`https://${domain}/robots.txt`, fetchImpl, resolveHost),
    fetchFile(`https://${domain}/llms.txt`, fetchImpl, resolveHost),
  ]);
  const robotsMissing = robots !== null && robots.status >= 400 && robots.status < 500;

  return {
    robotsTxt: robots?.ok ? robots.text : robotsMissing ? "" : null,
    robotsFetchedAt: robots?.ok || robotsMissing ? now : null,
    llmsPaths: llms?.ok ? extractLlmsPaths(domain, llms.text) : [],
  };
}
