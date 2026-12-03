// src/lib/agent-detect/robots.ts
// RFC 9309: an agent uses the groups naming its token; with none, the * groups.
// Among matching rules the longest pattern wins, and Allow wins a tie.
export type RobotsRule = { allow: boolean; pattern: string };
export type RobotsGroup = { agents: string[]; rules: RobotsRule[] };

// Bodies may be up to 500 KB, so these bound the per-request cost of isAllowed.
export const MAX_RULES = 2000;
const MAX_GROUPS = 200;
const MAX_PATTERN_LENGTH = 512;
const MAX_PATH_LENGTH = 2048;

export function parseRobots(text: string): RobotsGroup[] {
  const groups: RobotsGroup[] = [];
  let current: RobotsGroup | null = null;
  let lastWasAgent = false;
  let ruleCount = 0;
  for (const rawLine of text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    const sep = line.indexOf(":");
    if (!line || sep === -1) continue;
    const key = line.slice(0, sep).trim().toLowerCase();
    const value = line.slice(sep + 1).trim();
    if (key === "user-agent") {
      if (!lastWasAgent) {
        current = groups.length < MAX_GROUPS ? { agents: [], rules: [] } : null;
        if (current) groups.push(current);
      }
      current?.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (
      (key === "allow" || key === "disallow") &&
      current &&
      value !== "" &&
      value.length <= MAX_PATTERN_LENGTH &&
      ruleCount < MAX_RULES
    ) {
      current.rules.push({ allow: key === "allow", pattern: value });
      ruleCount++;
    }
  }
  return groups;
}

// Tenants control both robots.txt and request paths, so matching must stay
// O(pattern × path): no regex, and backtracking only to the last `*` seen.
function matches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith("$");
  if (anchored && path.length > MAX_PATH_LENGTH) return false;
  let p = (anchored ? pattern.slice(0, -1) : pattern).replace(/\*+/g, "*");
  if (!anchored && !p.endsWith("*")) p += "*";
  const s = path.slice(0, MAX_PATH_LENGTH);
  let i = 0;
  let j = 0;
  let star = -1;
  let mark = 0;
  while (j < s.length) {
    if (i < p.length && p[i] === "*") {
      star = i++;
      mark = j;
    } else if (i < p.length && p[i] === s[j]) {
      i++;
      j++;
    } else if (star !== -1) {
      i = star + 1;
      j = ++mark;
    } else {
      return false;
    }
  }
  while (i < p.length && p[i] === "*") i++;
  return i === p.length;
}

export function isAllowed(groups: RobotsGroup[] | null, token: string, path: string): boolean | null {
  if (!groups) return null;
  const t = token.toLowerCase();
  const own = groups.filter((g) => g.agents.includes(t));
  const applicable = own.length > 0 ? own : groups.filter((g) => g.agents.includes("*"));
  let best: { len: number; allow: boolean } | null = null;
  for (const rule of applicable.flatMap((g) => g.rules)) {
    if (!matches(rule.pattern, path)) continue;
    const len = rule.pattern.length;
    if (!best || len > best.len || (len === best.len && rule.allow)) best = { len, allow: rule.allow };
  }
  return best ? best.allow : true;
}
