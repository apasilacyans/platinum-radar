// src/lib/sites/sitemap.ts
// Sitemap reader for the pages screen's blind spots: sitemap URLs no agent has opened.
import type { FetchLike } from "@/lib/http";
import { fetchPublicText, type ResolveHost } from "./files";

const MAX_LOCS = 500;
const DEADLINE_MS = 6_000;
const LOC = /<loc(?:\s[^>]*)?>([\s\S]*?)<\/loc>/gi;

function decodeEntities(text: string): string {
  const cdata = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(text);
  if (cdata) return cdata[1].trim();
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

// Locs are returned as the full URLs the document lists; blindSpots decides which are on-site.
// A <sitemapindex> lists child sitemaps, anything else lists pages. Stops at 500 locs.
export function parseSitemap(xml: string): { pages: string[]; children: string[] } {
  const locs: string[] = [];
  for (const match of xml.matchAll(LOC)) {
    const loc = decodeEntities(match[1].trim());
    if (loc !== "") locs.push(loc);
    if (locs.length >= MAX_LOCS) break;
  }
  return /<sitemapindex[\s>]/i.test(xml) ? { pages: [], children: locs } : { pages: locs, children: [] };
}

// Returns the pathname when the URL is http(s) on exactly this domain.
function onSitePath(loc: string, domain: string): string | null {
  try {
    const url = new URL(loc);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.hostname.toLowerCase() === domain.toLowerCase() ? url.pathname : null;
  } catch {
    return null;
  }
}

// Reads https://{domain}/sitemap.xml, following same-site child sitemaps until 500 page URLs
// are collected or 6 seconds have passed since the call started, measured on the same clock the
// loop reads (Date.now()). The root is always read. `now` is kept for callers but does not set the
// deadline. A null body or a throw anywhere (including a refused private host) means "unreadable".
export async function blindSpots(
  domain: string,
  known: Set<string>,
  fetchImpl: FetchLike,
  resolveHost: ResolveHost | undefined,
  now: Date,
): Promise<{ paths: string[] } | { error: "unreadable" }> {
  try {
    const started = Date.now();
    const deadline = started + DEADLINE_MS;
    const queue = [`https://${domain}/sitemap.xml`];
    const visited = new Set(queue);
    const pages = new Set<string>();

    for (let i = 0; i < queue.length && pages.size < MAX_LOCS; i++) {
      if (i > 0 && Date.now() >= deadline) break;
      const body = await fetchPublicText(queue[i], fetchImpl, resolveHost);
      if (body === null) return { error: "unreadable" };
      const parsed = parseSitemap(body);
      for (const loc of parsed.pages) {
        const path = onSitePath(loc, domain);
        if (path !== null && pages.size < MAX_LOCS) pages.add(path);
      }
      for (const child of parsed.children) {
        if (onSitePath(child, domain) !== null && !visited.has(child)) {
          visited.add(child);
          queue.push(child);
        }
      }
    }
    return { paths: [...pages].filter((p) => !known.has(p)) };
  } catch {
    return { error: "unreadable" };
  }
}
