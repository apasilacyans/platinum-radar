// src/lib/human/rollup.ts
export type HumanHit = {
  ts: Date;
  visitorHash: string;
  path: string;
  referrerHost: string | null;
  utmSource: string | null;
  country: string | null;
  device: string;
  browser: string;
  os: string;
  engagedSeconds: number | null;
};

export type Breakdown = {
  path: string | null;
  isOther: boolean;
  pageviews: number;
};

export type SourceRow = {
  referrerHost: string | null;
  utmSource: string | null;
  isOther: boolean;
  pageviews: number;
};

export type HumanRollup = {
  daily: {
    pageviews: number;
    uniques: number;
    visits: number;
    bounces: number;
    engagedSeconds: number;
  };
  pages: Breakdown[];
  sources: SourceRow[];
  countries: { country: string | null; pageviews: number }[];
  devices: { device: string; browser: string; os: string; pageviews: number }[];
};

const VISIT_GAP_MS = 30 * 60 * 1000;
const TOP = 100;

export function rollupHits(hits: HumanHit[]): HumanRollup {
  const sorted = [...hits].sort((a, b) => {
    const byHash = a.visitorHash.localeCompare(b.visitorHash);
    return byHash !== 0 ? byHash : a.ts.getTime() - b.ts.getTime();
  });

  const uniques = new Set<string>();
  let visits = 0;
  let bounces = 0;
  let engagedSeconds = 0;
  let visitHash: string | undefined;
  let lastTs = 0;
  let visitHits = 0;
  let visitEngaged: number | null = null;

  const closeVisit = () => {
    if (visitHits === 0) return;
    visits += 1;
    if (visitHits === 1 && (visitEngaged === null || visitEngaged < 10)) bounces += 1;
    visitHits = 0;
  };

  const pages = new Map<string, number>();
  const sources = new Map<string, { referrerHost: string | null; utmSource: string | null; pageviews: number }>();
  const countries = new Map<string, { country: string | null; pageviews: number }>();
  const devices = new Map<string, { device: string; browser: string; os: string; pageviews: number }>();

  for (const hit of sorted) {
    uniques.add(hit.visitorHash);
    engagedSeconds += hit.engagedSeconds ?? 0;

    const ts = hit.ts.getTime();
    if (visitHash !== hit.visitorHash || ts - lastTs >= VISIT_GAP_MS) {
      closeVisit();
      visitHash = hit.visitorHash;
      visitHits = 1;
      visitEngaged = hit.engagedSeconds;
    } else {
      visitHits += 1;
    }
    lastTs = ts;

    pages.set(hit.path, (pages.get(hit.path) ?? 0) + 1);

    const sourceKey = `${hit.referrerHost}\0${hit.utmSource}`;
    const source = sources.get(sourceKey);
    if (source) source.pageviews += 1;
    else sources.set(sourceKey, { referrerHost: hit.referrerHost, utmSource: hit.utmSource, pageviews: 1 });

    const countryKey = `${hit.country}`;
    const country = countries.get(countryKey);
    if (country) country.pageviews += 1;
    else countries.set(countryKey, { country: hit.country, pageviews: 1 });

    const deviceKey = `${hit.device}\0${hit.browser}\0${hit.os}`;
    const device = devices.get(deviceKey);
    if (device) device.pageviews += 1;
    else devices.set(deviceKey, { device: hit.device, browser: hit.browser, os: hit.os, pageviews: 1 });
  }
  closeVisit();

  return {
    daily: {
      pageviews: hits.length,
      uniques: uniques.size,
      visits,
      bounces,
      engagedSeconds,
    },
    pages: topOther<Breakdown>(
      [...pages.entries()].map(([path, pageviews]) => ({
        key: path,
        row: { path, isOther: false, pageviews },
      })),
      (pageviews) => ({ path: null, isOther: true, pageviews }),
    ),
    sources: topOther<SourceRow>(
      [...sources.entries()].map(([key, row]) => ({
        key,
        row: { referrerHost: row.referrerHost, utmSource: row.utmSource, isOther: false, pageviews: row.pageviews },
      })),
      (pageviews) => ({ referrerHost: null, utmSource: null, isOther: true, pageviews }),
    ),
    countries: rankAll([...countries.entries()].map(([key, row]) => ({ key, row }))),
    devices: rankAll([...devices.entries()].map(([key, row]) => ({ key, row }))),
  };
}

function byPageviewsThenKey<T extends { pageviews: number }>(
  a: { key: string; row: T },
  b: { key: string; row: T },
): number {
  const byViews = b.row.pageviews - a.row.pageviews;
  return byViews !== 0 ? byViews : a.key.localeCompare(b.key);
}

function topOther<T extends { pageviews: number }>(
  items: { key: string; row: T }[],
  other: (pageviews: number) => T,
): T[] {
  items.sort(byPageviewsThenKey);
  const kept = items.slice(0, TOP).map((item) => item.row);
  const rest = items.slice(TOP).reduce((sum, item) => sum + item.row.pageviews, 0);
  if (rest > 0) kept.push(other(rest));
  return kept;
}

function rankAll<T extends { pageviews: number }>(items: { key: string; row: T }[]): T[] {
  return items.sort(byPageviewsThenKey).map((item) => item.row);
}
