// src/lib/agent-detect/robots.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { isAllowed, parseRobots } from "./robots";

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
