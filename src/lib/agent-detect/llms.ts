// src/lib/agent-detect/llms.ts
// llms.txt is tenant-controlled: input is capped and the link pieces are bounded
// and exclude delimiters, so a pile of unclosed links cannot backtrack quadratically.
const MAX_LLMS_BYTES = 100 * 1024;
const LINK = /\]\(([^()[\]\s]{1,2048})\)|<(https?:\/\/[^<>\s]{1,2048})>|(https?:\/\/[^\s)>\]]{1,2048})/g;

export function extractLlmsPaths(domain: string, llmsTxt: string): string[] {
  const site = domain.toLowerCase().replace(/^www\./, "");
  const paths = new Set<string>();
  for (const m of llmsTxt.slice(0, MAX_LLMS_BYTES).matchAll(LINK)) {
    const raw = m[1] ?? m[2] ?? m[3];
    let url: URL;
    try {
      url = new URL(raw, `https://${site}/`);
    } catch {
      continue;
    }
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    if (host !== site && !host.endsWith(`.${site}`)) continue;
    if (!/\.(md|txt)$/i.test(url.pathname)) continue;
    paths.add(url.pathname);
  }
  return [...paths].sort();
}

export function isLlmsPath(pathWithQuery: string, llmsPaths: string[]): boolean {
  const p = pathWithQuery.split(/[?#]/)[0];
  return p === "/llms.txt" || p === "/llms-full.txt" || llmsPaths.includes(p);
}
