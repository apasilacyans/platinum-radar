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
// Per file, not per group: repeating `User-agent` blocks must not multiply the budget.
export const MAX_FILE_PATTERN_CHARS = 32 * 1024;

export function parseRobots(text: string): RobotsGroup[] {
  const groups: RobotsGroup[] = [];
  let current: RobotsGroup | null = null;
  let patternChars = 0;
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
      ruleCount < MAX_RULES &&
      patternChars + value.length <= MAX_FILE_PATTERN_CHARS
    ) {
      current.rules.push({ allow: key === "allow", pattern: value });
      ruleCount++;
      patternChars += value.length;
    }
  }
  return groups;
}

// Tenants control both robots.txt and request paths: no regex and no backtracking. With only `*`
// wildcards, taking the leftmost match of each segment in turn is exact, because a later start
// can only leave less room for the rest. indexOf can still be quadratic on hostile segments, so
// the hard bound is the caller's deadline in isAllowed.
function matches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith("$");
  if (anchored && path.length > MAX_PATH_LENGTH) return false;
  const s = path.slice(0, MAX_PATH_LENGTH);
  const segments = (anchored ? pattern.slice(0, -1) : pattern).split("*");
  const last = segments.length - 1;
  if (!s.startsWith(segments[0])) return false;
  if (last === 0) return !anchored || s.length === segments[0].length;
  let pos = segments[0].length;
  for (let k = 1; k < last; k++) {
    const at = s.indexOf(segments[k], pos);
    if (at === -1) return false;
    pos = at + segments[k].length;
  }
  const tail = segments[last];
  return anchored ? s.length - tail.length >= pos && s.endsWith(tail) : s.indexOf(tail, pos) !== -1;
}

// `deadline` is a performance.now() value; once it passes, the verdict is unknown (null).
export function isAllowed(groups: RobotsGroup[] | null, token: string, path: string, deadline = Infinity): boolean | null {
  if (!groups) return null;
  const t = token.toLowerCase();
  const own = groups.filter((g) => g.agents.includes(t));
  const applicable = own.length > 0 ? own : groups.filter((g) => g.agents.includes("*"));
  let best: { len: number; allow: boolean } | null = null;
  for (const rule of applicable.flatMap((g) => g.rules)) {
    if (performance.now() > deadline) return null;
    if (!matches(rule.pattern, path)) continue;
    const len = rule.pattern.length;
    if (!best || len > best.len || (len === best.len && rule.allow)) best = { len, allow: rule.allow };
  }
  return best ? best.allow : true;
}
