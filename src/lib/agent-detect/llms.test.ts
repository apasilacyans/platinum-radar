// src/lib/agent-detect/llms.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { extractLlmsPaths, isLlmsPath } from "./llms";

const LLMS = `# Example
- [Pricing](https://example.com/llms-pricing.txt)
- [Docs](/docs/overview.md)
- [Shop](https://shop.example.com/products.md)
- [Other](https://other.com/x.md)
- [Page](https://example.com/about)
<https://www.example.com/faq.txt>`;

test("collects same-site .md and .txt links", () => {
  assert.deepEqual(extractLlmsPaths("example.com", LLMS), ["/docs/overview.md", "/faq.txt", "/llms-pricing.txt", "/products.md"]);
});

test("normalises a www-prefixed or uppercase domain", () => {
  assert.deepEqual(extractLlmsPaths("WWW.Example.com", LLMS), ["/docs/overview.md", "/faq.txt", "/llms-pricing.txt", "/products.md"]);
});

test("ignores lookalike domains", () => {
  const text = "- [A](https://evil-example.com/a.md)\n- [B](https://example.com.evil.io/b.md)";
  assert.deepEqual(extractLlmsPaths("example.com", text), []);
});

test("hostile input with many unclosed links finishes quickly", () => {
  const text = "](".repeat(50_000);
  const start = performance.now();
  assert.deepEqual(extractLlmsPaths("example.com", text), []);
  const elapsed = performance.now() - start;
  assert.ok(elapsed < 100, `took ${elapsed.toFixed(1)}ms`);
});

test("recognises llms paths, ignoring the query", () => {
  const paths = ["/llms-pricing.txt"];
  assert.equal(isLlmsPath("/llms.txt", paths), true);
  assert.equal(isLlmsPath("/llms-full.txt?x=1", paths), true);
  assert.equal(isLlmsPath("/llms-pricing.txt", paths), true);
  assert.equal(isLlmsPath("/pricing", paths), false);
});
