// src/lib/human/page.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanHost, cleanPath, cleanUtm } from "./page";

test("path, host, and utm are trimmed to the stored shape", () => {
  assert.equal(cleanPath("/pricing?q=secret#top"), "/pricing");
  assert.equal(cleanPath(""), "/");
  assert.equal(cleanHost("ChatGPT.com."), "chatgpt.com");
  assert.equal(cleanHost(""), null);
  assert.equal(cleanHost("not a host"), null);
  assert.equal(cleanUtm("  chatgpt  "), "chatgpt");
  assert.equal(cleanUtm(""), null);
  assert.equal(cleanUtm("x".repeat(250))?.length, 200);
});
