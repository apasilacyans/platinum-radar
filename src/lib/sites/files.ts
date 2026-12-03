// src/lib/sites/files.ts
import { extractLlmsPaths } from "@/lib/agent-detect/llms";
import { RADAR_USER_AGENT, type FetchLike } from "@/lib/http";

export type SiteFiles = { robotsTxt: string | null; robotsFetchedAt: Date | null; llmsPaths: string[] };

type Fetched = { ok: boolean; status: number; text: string } | null;

// robots.txt: 200 = rules, 4xx = no rules (allow all, stored as ""),
// 5xx or network failure = unknown (null), so robots_allowed stays null.
export async function fetchSiteFiles(domain: string, fetchImpl: FetchLike = fetch, now = new Date()): Promise<SiteFiles> {
  const get = async (path: string): Promise<Fetched> => {
    try {
      const res = await fetchImpl(`https://${domain}${path}`, {
        signal: AbortSignal.timeout(6_000),
        redirect: "follow",
        headers: { "user-agent": RADAR_USER_AGENT },
      });
      return { ok: res.ok, status: res.status, text: res.ok ? (await res.text()).slice(0, 500_000) : "" };
    } catch {
      return null;
    }
  };
  const [robots, llms] = await Promise.all([get("/robots.txt"), get("/llms.txt")]);
  const robotsMissing = robots !== null && robots.status >= 400 && robots.status < 500;

  return {
    robotsTxt: robots?.ok ? robots.text : robotsMissing ? "" : null,
    robotsFetchedAt: robots?.ok || robotsMissing ? now : null,
    llmsPaths: llms?.ok ? extractLlmsPaths(domain, llms.text) : [],
  };
}
