// src/lib/ingest/site-cache.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SiteRow } from "@/lib/sites/repo";
import { createSiteCache, toSiteContext } from "./site-cache";

const row = (key: string) => ({ id: `site-${key}`, teamId: "team-1", domain: "example.com", robotsTxt: null, llmsPaths: [] }) as unknown as SiteRow;

function counted(known: (key: string) => boolean) {
  const loads: string[] = [];
  const load = async (key: string) => {
    loads.push(key);
    return known(key) ? row(key) : null;
  };
  return { load, loads };
}

test("a hot key stays cached while unknown keys churn past the cap", async () => {
  const { load, loads } = counted((k) => k === "hot");
  const cache = createSiteCache(load, 60_000, () => 0, { maxEntries: 100 });
  assert.equal((await cache("hot"))?.id, "site-hot");
  for (let i = 0; i < 1000; i++) {
    await cache(`junk-${i}`);
    if (i % 50 === 0) await cache("hot");
  }
  assert.equal(loads.filter((k) => k === "hot").length, 1);
});

test("a known key survives a flood of unknown keys even when it is not hit", async () => {
  const { load, loads } = counted((k) => k === "quiet");
  const cache = createSiteCache(load, 60_000, () => 0, { maxEntries: 100 });
  await cache("quiet");
  for (let i = 0; i < 1000; i++) await cache(`junk-${i}`);
  await cache("quiet");
  assert.equal(loads.filter((k) => k === "quiet").length, 1);
});

test("the least recently used known key is evicted over the cap", async () => {
  const { load, loads } = counted(() => true);
  const cache = createSiteCache(load, 60_000, () => 0, { maxEntries: 2 });
  await cache("a");
  await cache("b");
  await cache("a");
  await cache("c");
  await cache("a");
  await cache("b");
  assert.deepEqual(loads, ["a", "b", "c", "b"]);
});

test("unknown keys are cached for 10 seconds, known keys for the full TTL", async () => {
  let t = 0;
  const { load, loads } = counted((k) => k === "known");
  const cache = createSiteCache(load, 60_000, () => t);
  await cache("known");
  await cache("missing");
  t = 9_000;
  await cache("known");
  await cache("missing");
  assert.deepEqual(loads, ["known", "missing"]);
  t = 11_000;
  await cache("known");
  await cache("missing");
  assert.deepEqual(loads, ["known", "missing", "missing"]);
});

test("concurrent misses for one key cause one load", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  let calls = 0;
  const cache = createSiteCache(async (k) => {
    calls++;
    await gate;
    return row(k);
  });
  const pending = Promise.all(Array.from({ length: 20 }, () => cache("k")));
  release();
  const results = await pending;
  assert.equal(calls, 1);
  assert.ok(results.every((r) => r?.id === "site-k"));
});

test("a failed load is not cached", async () => {
  let fail = true;
  const cache = createSiteCache(async (k) => {
    if (fail) throw new Error("db down");
    return row(k);
  });
  await assert.rejects(cache("k"));
  fail = false;
  assert.equal((await cache("k"))?.id, "site-k");
});

test("peek returns known sites without loading, and refreshes stale ones in the background", async () => {
  let t = 0;
  let exists = true;
  const loads: string[] = [];
  const cache = createSiteCache(
    async (k) => {
      loads.push(k);
      return exists ? row(k) : null;
    },
    60_000,
    () => t,
  );
  assert.equal(cache.peek("k"), undefined, "a miss never loads");
  assert.deepEqual(loads, []);
  await cache("k");
  assert.equal(cache.peek("k")?.id, "site-k");
  assert.deepEqual(loads, ["k"]);
  await cache("gone-before");
  assert.equal(cache.peek("gone-before")?.id, "site-gone-before");
  exists = false;
  t = 61_000;
  assert.equal(cache.peek("k")?.id, "site-k", "a stale known site is served while it refreshes");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(loads, ["k", "gone-before", "k"]);
  assert.equal(cache.peek("k"), undefined, "a revoked key stops being served after the refresh");
});

test("the site context carries the human analytics switch", () => {
  const ctx = toSiteContext({
    id: "s",
    teamId: "t",
    domain: "example.com",
    robotsTxt: null,
    llmsPaths: [],
    humanAnalytics: false,
  } as never);
  assert.equal(ctx.humanAnalytics, false);
});
