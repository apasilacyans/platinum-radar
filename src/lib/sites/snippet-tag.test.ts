// src/lib/sites/snippet-tag.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { snippetTag } from "./snippet-tag";

test("builds the one-line install tag", () => {
  assert.equal(
    snippetTag("https://radar.example.com", "pk_abc"),
    '<script async src="https://radar.example.com/a.js" data-site="pk_abc"></script>',
  );
  assert.equal(snippetTag("https://radar.example.com/", "pk_abc"), snippetTag("https://radar.example.com", "pk_abc"));
});
