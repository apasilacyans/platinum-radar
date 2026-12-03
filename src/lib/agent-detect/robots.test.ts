// src/lib/agent-detect/robots.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { isAllowed, MAX_FILE_PATTERN_CHARS, MAX_RULES, parseRobots } from "./robots";

const ROBOTS = "\uFEFF# comment\r\nUser-agent: GPTBot\r\nDisallow: /private\r\n\r\nUSER-AGENT: *\r\nDisallow: /admin\r\nAllow: /admin/public\r\nDisallow: /*.pdf$\r\nSitemap: https://example.com/sitemap.xml\r\n";

test("an agent's own group applies, other agents fall back to *", () => {
  const rules = parseRobots(ROBOTS);
  assert.equal(isAllowed(rules, "GPTBot", "/private/x"), false);
  assert.equal(isAllowed(rules, "GPTBot", "/admin"), true, "GPTBot has its own group, so * does not apply");
  assert.equal(isAllowed(rules, "ClaudeBot", "/private/x"), true);
  assert.equal(isAllowed(rules, "ClaudeBot", "/admin/settings"), false);
});

test("the longest match wins and Allow wins a tie", () => {
  const rules = parseRobots(ROBOTS);
  assert.equal(isAllowed(rules, "ClaudeBot", "/admin/public/page"), true);
  const tie = parseRobots("User-agent: *\nDisallow: /a\nAllow: /a");
  assert.equal(isAllowed(tie, "x", "/a"), true);
});

test("wildcards and $ anchors", () => {
  const rules = parseRobots(ROBOTS);
  assert.equal(isAllowed(rules, "ClaudeBot", "/files/menu.pdf"), false);
  assert.equal(isAllowed(rules, "ClaudeBot", "/files/menu.pdf?x=1"), true);
});

test("a mid-pattern wildcard matches as a prefix without $", () => {
  const rules = parseRobots("User-agent: *\nDisallow: /a*b\n");
  assert.equal(isAllowed(rules, "x", "/axxb/zz"), false);
  assert.equal(isAllowed(rules, "x", "/axx"), true);
});

test("a $ that is not last is a literal", () => {
  const rules = parseRobots("User-agent: *\nDisallow: /a$b\n");
  assert.equal(isAllowed(rules, "x", "/a$b/c"), false);
  assert.equal(isAllowed(rules, "x", "/a"), true);
});

test("a hostile wildcard pattern is evaluated in linear time", () => {
  const rules = parseRobots(`User-agent: *\nDisallow: /${"*a".repeat(20)}*b\n`);
  const path = `/${"a".repeat(1999)}`;
  const start = performance.now();
  const result = isAllowed(rules, "x", path);
  const elapsed = performance.now() - start;
  assert.equal(result, true);
  assert.ok(elapsed < 50, `took ${elapsed.toFixed(1)}ms`);
});

test("rules longer than 512 characters are dropped", () => {
  const rules = parseRobots(`User-agent: *\nDisallow: /${"a".repeat(512)}\n`);
  assert.deepEqual(rules[0].rules, []);
});

test("at most MAX_RULES rules are kept and evaluation stays fast", () => {
  const rules = parseRobots(`User-agent: *\n${"Disallow: /x*\n".repeat(5000)}`);
  assert.equal(rules.flatMap((g) => g.rules).length, MAX_RULES);
  const start = performance.now();
  const result = isAllowed(rules, "x", `/${"a".repeat(2047)}`);
  const elapsed = performance.now() - start;
  assert.equal(result, true);
  assert.ok(elapsed < 50, `took ${elapsed.toFixed(1)}ms`);
});

const HOSTILE_PATTERN = `/${"a".repeat(250)}*${"a".repeat(250)}b`;

test("2000 hostile wildcard rules against a long path stay under 50 ms", () => {
  const groups = [{ agents: ["*"], rules: Array.from({ length: MAX_RULES }, () => ({ allow: false, pattern: HOSTILE_PATTERN })) }];
  const path = `/${"a".repeat(2047)}`;
  isAllowed(groups, "x", path);
  const start = performance.now();
  const result = isAllowed(groups, "x", path);
  const elapsed = performance.now() - start;
  assert.equal(result, true);
  assert.ok(elapsed < 50, `took ${elapsed.toFixed(1)}ms`);
});

test("the same hostile robots.txt parsed and evaluated stays under 50 ms per call", () => {
  const rules = parseRobots(`User-agent: *\n${`Disallow: ${HOSTILE_PATTERN}\n`.repeat(MAX_RULES)}`);
  const path = `/${"a".repeat(2047)}`;
  const start = performance.now();
  const result = isAllowed(rules, "x", path);
  const elapsed = performance.now() - start;
  assert.equal(result, true);
  assert.ok(elapsed < 50, `took ${elapsed.toFixed(1)}ms`);
});

// indexOf is quadratic when a segment's suffix matches and the mismatch sits near its front.
const QUADRATIC_PATTERN = `/*${"a".repeat(255)}b${"a".repeat(254)}`;
const ONE_GROUP = `User-agent: gptbot\n${`Disallow: ${QUADRATIC_PATTERN}\n`.repeat(MAX_RULES)}`;
const REPEATED_GROUPS = `User-agent: gptbot\nDisallow: ${QUADRATIC_PATTERN}\n`.repeat(Math.floor(500_000 / (QUADRATIC_PATTERN.length + 30)));
const patternChars = (groups: ReturnType<typeof parseRobots>) => groups.flatMap((g) => g.rules).reduce((n, r) => n + r.pattern.length, 0);

test("pattern characters are capped at 32 KB per file, even across repeated groups", () => {
  assert.ok(REPEATED_GROUPS.length <= 500_000 && REPEATED_GROUPS.length > 480_000);
  for (const text of [ONE_GROUP, REPEATED_GROUPS]) {
    const total = patternChars(parseRobots(text));
    assert.ok(total <= MAX_FILE_PATTERN_CHARS, `kept ${total} characters`);
    assert.ok(total > MAX_FILE_PATTERN_CHARS - QUADRATIC_PATTERN.length);
  }
});

test("a single call against quadratic indexOf shapes stays under 50 ms", () => {
  for (const text of [ONE_GROUP, REPEATED_GROUPS]) {
    const rules = parseRobots(text);
    const path = `/${"a".repeat(2047)}`;
    const start = performance.now();
    const result = isAllowed(rules, "GPTBot", path);
    const elapsed = performance.now() - start;
    assert.equal(result, true);
    assert.ok(elapsed < 50, `took ${elapsed.toFixed(1)}ms`);
  }
});

test("a spent deadline makes the verdict unknown", () => {
  const rules = parseRobots("User-agent: *\nDisallow: /private\n");
  assert.equal(isAllowed(rules, "x", "/private/a", performance.now() - 1), null);
  assert.equal(isAllowed(rules, "x", "/private/a", performance.now() + 1000), false);
  assert.equal(isAllowed(rules, "x", "/private/a"), false);
});

test("the file-wide cap still keeps the first 32 KB of a single group", () => {
  const rules = parseRobots(`User-agent: *\n${`Disallow: ${HOSTILE_PATTERN}\n`.repeat(MAX_RULES)}`);
  const total = rules[0].rules.reduce((n, r) => n + r.pattern.length, 0);
  assert.ok(total <= MAX_FILE_PATTERN_CHARS, `kept ${total} characters`);
  assert.equal(rules[0].rules.length, Math.floor(MAX_FILE_PATTERN_CHARS / HOSTILE_PATTERN.length));
});

test("several wildcards match segments in order", () => {
  const rules = parseRobots("User-agent: *\nDisallow: /a*b*c\nAllow: /*.html$\n");
  assert.equal(isAllowed(rules, "x", "/a/x/b/y/c/z"), false);
  assert.equal(isAllowed(rules, "x", "/a/c/b"), true);
  assert.equal(isAllowed(rules, "x", "/page.html"), true);
  assert.equal(isAllowed(rules, "x", "/page.html.bak"), true);
  const overlap = parseRobots("User-agent: *\nDisallow: /ab*ba$\n");
  assert.equal(isAllowed(overlap, "x", "/aba"), true, "the last segment must not overlap the prefix");
  assert.equal(isAllowed(overlap, "x", "/abba"), false);
});

test("at most 200 groups are kept", () => {
  const rules = parseRobots(Array.from({ length: 300 }, (_, i) => `User-agent: bot${i}\nDisallow: /\n`).join("\n"));
  assert.equal(rules.length, 200);
  assert.equal(isAllowed(rules, "bot250", "/x"), true);
});

test("an anchored pattern does not match a truncated path", () => {
  const rules = parseRobots("User-agent: *\nDisallow: /*a$\n");
  assert.equal(isAllowed(rules, "x", `/${"a".repeat(2047)}`), false);
  assert.equal(isAllowed(rules, "x", `/${"a".repeat(2047)}b`), true);
});

test("token matching ignores case; empty Disallow allows everything", () => {
  const rules = parseRobots("User-agent: gptbot\nDisallow:\n");
  assert.equal(isAllowed(rules, "GPTBot", "/anything"), true);
});

test("consecutive user-agent lines share one group", () => {
  const rules = parseRobots("User-agent: GPTBot\nUser-agent: ClaudeBot\nDisallow: /\n");
  assert.equal(isAllowed(rules, "GPTBot", "/x"), false);
  assert.equal(isAllowed(rules, "ClaudeBot", "/x"), false);
  assert.equal(isAllowed(rules, "PerplexityBot", "/x"), true);
});

test("no robots.txt known means null; an empty one allows all", () => {
  assert.equal(isAllowed(null, "GPTBot", "/x"), null);
  assert.equal(isAllowed(parseRobots(""), "GPTBot", "/x"), true);
});
