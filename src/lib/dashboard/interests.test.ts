// src/lib/dashboard/interests.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyTopic } from "./interests";

test("plan is pricing and platinum is other", () => {
  assert.equal(classifyTopic("/pricing"), "pricing");
  assert.equal(classifyTopic("the plan"), "pricing");
  assert.equal(classifyTopic("platinum"), "other");
  assert.equal(classifyTopic("planning"), "other");
  assert.equal(classifyTopic("/contact"), "contact");
  // Topics are tried in spec order, not word order: pricing comes before contact.
  assert.equal(classifyTopic("contact pricing"), "pricing");
});
