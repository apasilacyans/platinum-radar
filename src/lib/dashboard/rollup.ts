// src/lib/dashboard/rollup.ts
export type AgentHit = {
  teamId: string;
  siteId: string;
  ts: Date;
  visitId: string;
  agent: string;
  category: string;
  verification: string;
  type: string;
  path: string;
  robotsAllowed: boolean | null;
  isLlms: boolean;
  depth: number | null;
};

export type StatRow = {
  teamId: string;
  siteId: string;
  day: string;
  agent: string;
  category: string;
  verification: string;
  path: string | null;
  events: number;
  pageviews: number;
  visits: number;
  maxScroll: number | null;
  robotsViolations: number;
  llmsHits: number;
};

const SCROLL_DEPTHS = new Set([25, 50, 75, 100]);

function pathname(path: string): string {
  const name = path.split(/[?#]/)[0].slice(0, 2048);
  return name === "" ? "/" : name;
}

function scrollDepth(hit: AgentHit): number | null {
  if (hit.type !== "scroll" || hit.depth === null || !SCROLL_DEPTHS.has(hit.depth)) return null;
  return hit.depth;
}

type Acc = {
  teamId: string;
  siteId: string;
  day: string;
  agent: string;
  category: string;
  verification: string;
  events: number;
  pageviews: number;
  visits: Set<string>;
  maxScroll: number | null;
  robotsViolations: number;
  llmsHits: number;
};

function emptyAcc(hit: AgentHit, day: string): Acc {
  return {
    teamId: hit.teamId,
    siteId: hit.siteId,
    day,
    agent: hit.agent,
    category: hit.category,
    verification: hit.verification,
    events: 0,
    pageviews: 0,
    visits: new Set(),
    maxScroll: null,
    robotsViolations: 0,
    llmsHits: 0,
  };
}

function addHit(acc: Acc, hit: AgentHit): void {
  acc.events += 1;
  if (hit.type === "pageview") acc.pageviews += 1;
  acc.visits.add(hit.visitId);
  const depth = scrollDepth(hit);
  if (depth !== null) acc.maxScroll = acc.maxScroll === null ? depth : Math.max(acc.maxScroll, depth);
  if (hit.robotsAllowed === false) acc.robotsViolations += 1;
  if (hit.isLlms === true) acc.llmsHits += 1;
}

function toRow(acc: Acc, path: string | null): StatRow {
  return {
    teamId: acc.teamId,
    siteId: acc.siteId,
    day: acc.day,
    agent: acc.agent,
    category: acc.category,
    verification: acc.verification,
    path,
    events: acc.events,
    pageviews: acc.pageviews,
    visits: acc.visits.size,
    maxScroll: path === null ? null : acc.maxScroll,
    robotsViolations: acc.robotsViolations,
    llmsHits: acc.llmsHits,
  };
}

type Group = { total: Acc; paths: Map<string, Acc> };

export function rollupAgentHits(hits: AgentHit[]): StatRow[] {
  const groups = new Map<string, Group>();

  for (const hit of hits) {
    const day = hit.ts.toISOString().slice(0, 10);
    const key = `${hit.teamId}\0${hit.siteId}\0${day}\0${hit.agent}\0${hit.category}\0${hit.verification}`;
    let group = groups.get(key);
    if (!group) {
      group = { total: emptyAcc(hit, day), paths: new Map() };
      groups.set(key, group);
    }
    addHit(group.total, hit);
    const path = pathname(hit.path);
    let pathAcc = group.paths.get(path);
    if (!pathAcc) {
      pathAcc = emptyAcc(hit, day);
      group.paths.set(path, pathAcc);
    }
    addHit(pathAcc, hit);
  }

  const rows: StatRow[] = [];
  for (const group of groups.values()) {
    for (const [path, acc] of group.paths) rows.push(toRow(acc, path));
    rows.push(toRow(group.total, null));
  }
  return rows;
}
