// src/lib/agent-detect/llms.ts
const LINK = /\]\(([^)\s]+)\)|<(https?:\/\/[^>\s]+)>|(https?:\/\/[^\s)>\]]+)/g;

export function extractLlmsPaths(domain: string, llmsTxt: string): string[] {
  const paths = new Set<string>();
  for (const m of llmsTxt.matchAll(LINK)) {
    const raw = m[1] ?? m[2] ?? m[3];
    let url: URL;
    try {
      url = new URL(raw, `https://${domain}/`);
    } catch {
      continue;
    }
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    if (host !== domain && !host.endsWith(`.${domain}`)) continue;
    if (!/\.(md|txt)$/i.test(url.pathname)) continue;
    paths.add(url.pathname);
  }
  return [...paths].sort();
}

export function isLlmsPath(pathWithQuery: string, llmsPaths: string[]): boolean {
  const p = pathWithQuery.split(/[?#]/)[0];
  return p === "/llms.txt" || p === "/llms-full.txt" || llmsPaths.includes(p);
}
