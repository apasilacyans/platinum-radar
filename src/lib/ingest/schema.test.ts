// src/lib/ingest/schema.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { collectBodySchema } from "./schema";

const event = { type: "pageview", t: 1, path: "/", data: {} };
const snippet = { kind: "snippet", key: "pk_abcdefghijklmnopqrstuvwx", score: 90, agentHint: null, events: [event] };

test("accepts the three body kinds", () => {
  assert.equal(collectBodySchema.safeParse(snippet).success, true);
  assert.equal(collectBodySchema.safeParse({ kind: "ai_referral", key: snippet.key, source: "chatgpt", path: "/" }).success, true);
  const hit = { t: 1, method: "GET", path: "/", ip: "1.2.3.4", headers: { "user-agent": "GPTBot" }, status: 200, bytes: null, ttfbMs: null, cf: null };
  assert.equal(collectBodySchema.safeParse({ kind: "server", source: "worker", hits: [hit] }).success, true);
});

test("rejects 51 events, an unknown event type, and a bad key", () => {
  assert.equal(collectBodySchema.safeParse({ ...snippet, events: Array(51).fill(event) }).success, false);
  assert.equal(collectBodySchema.safeParse({ ...snippet, events: [{ ...event, type: "hover" }] }).success, false);
  assert.equal(collectBodySchema.safeParse({ ...snippet, key: "xk_abcdefghijklmnopqrstuvwx" }).success, false);
  assert.equal(collectBodySchema.safeParse({ ...snippet, key: "pk_short" }).success, false);
});

test("a secret-key shape parses so the handler can refuse it with 401", () => {
  assert.equal(collectBodySchema.safeParse({ ...snippet, key: "sk_abcdefghijklmnopqrstuvwx" }).success, true);
});

test("rejects an unknown AI source and an unknown kind", () => {
  assert.equal(collectBodySchema.safeParse({ kind: "ai_referral", key: snippet.key, source: "bard", path: "/" }).success, false);
  assert.equal(collectBodySchema.safeParse({ kind: "other" }).success, false);
});
