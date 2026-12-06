// src/lib/agent-detect/classify.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { identifyAgent, isScriptClient, productToken } from "./classify";
import { AGENTS } from "./registry";

const CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

test("GPTBot is a training crawler", () => {
  const a = identifyAgent("Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)");
  assert.equal(a?.name, "GPTBot");
  assert.equal(a?.category, "training_crawler");
});

test("ChatGPT-User is a user fetcher, OAI-SearchBot a search crawler", () => {
  assert.equal(identifyAgent("Mozilla/5.0 (compatible; ChatGPT-User/1.0; +https://openai.com/bot)")?.category, "user_fetcher");
  assert.equal(identifyAgent("Mozilla/5.0 (compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot)")?.category, "search_crawler");
});

test("Anthropic's three bots are told apart", () => {
  assert.equal(identifyAgent("Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)")?.name, "ClaudeBot");
  assert.equal(identifyAgent("Mozilla/5.0 (compatible; Claude-User/1.0)")?.name, "Claude-User");
  assert.equal(identifyAgent("Mozilla/5.0 (compatible; Claude-SearchBot/1.0)")?.name, "Claude-SearchBot");
});

test("Perplexity's bots are told apart", () => {
  assert.equal(identifyAgent("Mozilla/5.0 (compatible; PerplexityBot/1.0)")?.name, "PerplexityBot");
  assert.equal(identifyAgent("Mozilla/5.0 (compatible; Perplexity-User/1.0)")?.name, "Perplexity-User");
});

test("a normal browser and script clients are not registry agents", () => {
  assert.equal(identifyAgent(CHROME), null);
  assert.equal(identifyAgent("python-requests/2.31.0"), null);
  assert.equal(identifyAgent(""), null);
  assert.equal(identifyAgent(undefined), null);
});

test("script clients are recognised", () => {
  for (const ua of ["python-requests/2.31.0", "curl/8.4.0", "Go-http-client/2.0", "axios/1.6.0", "Scrapy/2.11 (+https://scrapy.org)", "node", ""]) {
    assert.equal(isScriptClient(ua), true, ua);
  }
  assert.equal(isScriptClient(CHROME), false);
});

test("productToken names unidentified clients", () => {
  assert.equal(productToken("python-requests/2.31.0"), "python-requests");
  assert.equal(productToken(""), "(empty user agent)");
  assert.equal(productToken(undefined), "(empty user agent)");
});

test("registry names are unique and every agent has a robots token", () => {
  const names = AGENTS.map((a) => a.name);
  assert.equal(new Set(names).size, names.length);
  for (const a of AGENTS) assert.ok(a.robotsToken.length > 0, a.name);
});
