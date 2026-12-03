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

test("recognises llms paths, ignoring the query", () => {
  const paths = ["/llms-pricing.txt"];
  assert.equal(isLlmsPath("/llms.txt", paths), true);
  assert.equal(isLlmsPath("/llms-full.txt?x=1", paths), true);
  assert.equal(isLlmsPath("/llms-pricing.txt", paths), true);
  assert.equal(isLlmsPath("/pricing", paths), false);
});
