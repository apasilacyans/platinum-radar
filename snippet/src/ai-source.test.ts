// snippet/src/ai-source.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { detectAiSource } from "./ai-source";

test("referrers from AI tools", () => {
  assert.equal(detectAiSource("https://chatgpt.com/", "https://example.com/"), "chatgpt");
  assert.equal(detectAiSource("https://chat.openai.com/c/1", "https://example.com/"), "chatgpt");
  assert.equal(detectAiSource("https://www.perplexity.ai/search", "https://example.com/"), "perplexity");
  assert.equal(detectAiSource("https://claude.ai/chat/1", "https://example.com/"), "claude");
  assert.equal(detectAiSource("https://gemini.google.com/app", "https://example.com/"), "gemini");
  assert.equal(detectAiSource("https://copilot.microsoft.com/", "https://example.com/"), "copilot");
});

test("utm_source wins and the referrer may be empty", () => {
  assert.equal(detectAiSource("", "https://example.com/menu?utm_source=chatgpt.com"), "chatgpt");
  assert.equal(detectAiSource("https://google.com/", "https://example.com/?utm_source=perplexity"), "perplexity");
});

test("everything else is null", () => {
  assert.equal(detectAiSource("https://google.com/", "https://example.com/"), null);
  assert.equal(detectAiSource("https://notchatgpt.com/", "https://example.com/"), null);
  assert.equal(detectAiSource("garbage", "garbage"), null);
  assert.equal(detectAiSource("", "https://example.com/?utm_source=constructor"), null);
});
