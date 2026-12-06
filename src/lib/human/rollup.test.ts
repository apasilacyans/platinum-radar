// src/lib/human/rollup.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { rollupHits, type HumanHit } from "./rollup";

const t0 = new Date("2026-12-03T10:00:00Z");
const hit = (over: Partial<HumanHit> = {}): HumanHit => ({
  ts: t0,
  visitorHash: "h".repeat(32),
  path: "/",
  referrerHost: null,
  utmSource: null,
  country: "DE",
  device: "desktop",
  browser: "chrome",
  os: "windows",
  engagedSeconds: 30,
  ...over,
});

test("twenty minutes is one visit and thirty minutes is two, and a missing leave bounces", () => {
  const one = rollupHits([
    hit(),
    hit({ ts: new Date(t0.getTime() + 20 * 60 * 1000), path: "/pricing" }),
  ]);
  assert.equal(one.daily.visits, 1);
  assert.equal(one.daily.bounces, 0);
  assert.equal(one.daily.uniques, 1);
  assert.equal(one.daily.pageviews, 2);

  const split = rollupHits([
    hit({ engagedSeconds: null }),
    hit({ ts: new Date(t0.getTime() + 30 * 60 * 1000), engagedSeconds: null }),
  ]);
  assert.equal(split.daily.visits, 2);
  assert.equal(split.daily.bounces, 2);
});

test("the 101st page is other, direct traffic stays its own row, and the total counts every view", () => {
  const hits = Array.from({ length: 150 }, (_, i) =>
    hit({
      visitorHash: `h${i}`.padEnd(32, "x"),
      path: `/p/${i % 120}`,
      referrerHost: i === 0 ? null : `ref${i % 5}.example`,
      utmSource: null,
      engagedSeconds: 30,
    }),
  );
  const rollup = rollupHits(hits);
  assert.equal(rollup.daily.pageviews, 150);
  assert.equal(rollup.pages.filter((p) => !p.isOther).length, 100);
  assert.equal(rollup.pages.find((p) => p.isOther)?.pageviews, 150 - rollup.pages.filter((p) => !p.isOther).reduce((s, p) => s + p.pageviews, 0));
  const direct = rollupHits([hit({ referrerHost: null, utmSource: null })]);
  assert.equal(direct.sources.length, 1);
  assert.equal(direct.sources[0].isOther, false);
  assert.equal(direct.sources[0].referrerHost, null);
});
