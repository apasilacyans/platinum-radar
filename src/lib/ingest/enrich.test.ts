// src/lib/ingest/enrich.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AsnLookup } from "@/lib/agent-detect/asn";
import { buildRangeIndex } from "@/lib/agent-detect/ranges";
import { parseRobots } from "@/lib/agent-detect/robots";
import { clampTs, enrichServerBatch, enrichSnippetBatch, type EnrichContext } from "./enrich";
import type { ServerBatch, SnippetBatch } from "./schema";

const NOW = new Date("2026-12-02T15:00:00Z");
const asn: AsnLookup = (ip) =>
  ip.startsWith("20.")
    ? { asn: 8075, org: "MICROSOFT-CORP-MSN-AS-BLOCK", country: "US" }
    : ip.startsWith("81.")
      ? { asn: 3320, org: "DTAG Internet service provider operations", country: "DE" }
      : null;

const ctx: EnrichContext = {
  site: { id: "site-1", teamId: "team-1", domain: "example.com", robots: parseRobots("User-agent: GPTBot\nDisallow: /private"), llmsPaths: ["/llms-pricing.txt"] },
  ranges: buildRangeIndex([{ agent: "GPTBot", cidr: "20.171.206.0/24" }]),
  asn,
  salt: "salt",
  now: NOW,
};

const hit = (ua: string, ip: string, path = "/") => ({
  t: NOW.getTime(),
  method: "GET",
  path,
  ip,
  headers: { "User-Agent": ua, Cookie: "secret=1", Authorization: "Bearer x", Accept: "*/*" },
  status: 200,
  bytes: 1234,
  ttfbMs: 40,
  cf: { asn: 8075 },
});
const server = (...hits: ServerBatch["hits"]): ServerBatch => ({ kind: "server", source: "worker", hits });

test("a real GPTBot is verified, keeps its full IP, and is flagged on a disallowed path", () => {
  const [row] = enrichServerBatch(server(hit("GPTBot/1.2", "20.171.206.5", "/private/x")), ctx);
  assert.equal(row.agent, "GPTBot");
  assert.equal(row.category, "training_crawler");
  assert.equal(row.verification, "verified");
  assert.equal(row.ip, "20.171.206.5");
  assert.equal(row.asn, 8075);
  assert.equal(row.country, "US");
  assert.equal(row.robotsAllowed, false);
  assert.equal(row.type, "request");
  assert.equal(row.source, "worker");
});

test("cookies and auth headers are never stored", () => {
  const [row] = enrichServerBatch(server(hit("GPTBot/1.2", "20.171.206.5")), ctx);
  const headers = (row.raw as { headers: Record<string, string> }).headers;
  assert.equal(headers.cookie, undefined);
  assert.equal(headers.authorization, undefined);
  assert.equal(headers["user-agent"], "GPTBot/1.2");
  assert.equal(headers.accept, "*/*");
});

test("forwarded-IP and credential-like headers are never stored", () => {
  const h = {
    ...hit("GPTBot/1.2", "81.17.42.9"),
    headers: {
      "User-Agent": "GPTBot/1.2",
      "Accept-Language": "en-US",
      "X-Forwarded-For": "81.17.42.9",
      "CF-Connecting-IP": "81.17.42.9",
      Forwarded: "for=81.17.42.9",
      "X-Real-IP": "81.17.42.9",
      "True-Client-IP": "81.17.42.9",
      "X-Api-Key": "k",
      "X-Auth-Token": "t",
      "X-Amz-Security-Token": "a",
      "X-CSRF-Token": "c",
      "Proxy-Authorization": "Basic x",
      "Set-Cookie": "a=1",
      COOKIE: "b=2",
    },
  };
  const [row] = enrichServerBatch(server(h), ctx);
  const headers = (row.raw as { headers: Record<string, string> }).headers;
  assert.deepEqual(Object.keys(headers).sort(), ["accept-language", "user-agent"]);
});

test("precise Cloudflare location is dropped only when the IP is truncated", () => {
  const cf = { asn: 3320, country: "DE", city: "Berlin", postalCode: "10115", latitude: "52.5", longitude: "13.4", metroCode: "1", region: "Berlin", regionCode: "BE", timezone: "Europe/Berlin", colo: "FRA" };
  const [home] = enrichServerBatch(server({ ...hit("GPTBot/1.2", "81.17.42.9"), cf }), ctx);
  assert.deepEqual((home.raw as Record<string, unknown>).cf, { asn: 3320, country: "DE", colo: "FRA" });
  const [cloud] = enrichServerBatch(server({ ...hit("GPTBot/1.2", "20.171.206.5"), cf }), ctx);
  assert.deepEqual((cloud.raw as Record<string, unknown>).cf, cf);
});

test("stored user agents are capped at 1024 characters", () => {
  const ua = "GPTBot/1.2 " + "x".repeat(3000);
  const [srv] = enrichServerBatch(server({ ...hit(ua, "20.171.206.5"), headers: { "User-Agent": ua } }), ctx);
  assert.equal(srv.agent, "GPTBot");
  assert.equal((srv.raw as { headers: Record<string, string> }).headers["user-agent"].length, 1024);
  const batch: SnippetBatch = { kind: "snippet", key: "pk_abcdefghijklmnopqrstuvwx", score: 90, agentHint: null, events: [{ type: "pageview", t: NOW.getTime(), path: "/", data: {} }] };
  const [snip] = enrichSnippetBatch(batch, { ip: "81.17.42.9", userAgent: "Mozilla/5.0 " + "y".repeat(3000) }, ctx);
  assert.equal((snip.raw as { userAgent: string }).userAgent.length, 1024);
});

test("a fake GPTBot from a home network is spoofed and its IP truncated", () => {
  const [row] = enrichServerBatch(server(hit("GPTBot/1.2", "81.17.42.9")), ctx);
  assert.equal(row.verification, "spoofed");
  assert.equal(row.ip, "81.17.42.0/24");
});

test("a script client is unidentified automation with no robots verdict", () => {
  const [row] = enrichServerBatch(server(hit("python-requests/2.31.0", "81.17.42.9", "/private")), ctx);
  assert.equal(row.category, "unidentified_automation");
  assert.equal(row.agent, "python-requests");
  assert.equal(row.verification, "unverified");
  assert.equal(row.robotsAllowed, null);
});

test("llms.txt fetches are flagged", () => {
  const rows = enrichServerBatch(server(hit("ClaudeBot/1.0", "81.1.1.1", "/llms.txt"), hit("ClaudeBot/1.0", "81.1.1.1", "/llms-pricing.txt?v=2"), hit("ClaudeBot/1.0", "81.1.1.1", "/about")), ctx);
  assert.deepEqual(rows.map((r) => r.isLlms), [true, true, false]);
});

test("snippet events are likely browser agents with one visit and fingerprint once", () => {
  const batch: SnippetBatch = {
    kind: "snippet",
    key: "pk_abcdefghijklmnopqrstuvwx",
    score: 88.6,
    agentHint: "Playwright",
    fingerprint: { tz: "UTC" },
    signals: { webdriver: true },
    events: [
      { type: "pageview", t: NOW.getTime(), path: "/pricing", data: { title: "Pricing" } },
      { type: "click", t: NOW.getTime(), path: "/pricing", data: { tag: "a" } },
    ],
  };
  const rows = enrichSnippetBatch(batch, { ip: "81.17.42.9", userAgent: "Mozilla/5.0 HeadlessChrome/131" }, ctx);
  assert.equal(rows.length, 2);
  for (const r of rows) {
    assert.equal(r.category, "browser_agent");
    assert.equal(r.verification, "likely");
    assert.equal(r.agent, "Playwright");
    assert.equal(r.score, 89);
    assert.equal(r.ip, "81.17.42.0/24");
    assert.equal(r.source, "snippet");
  }
  assert.equal(rows[0].visitId, rows[1].visitId);
  assert.deepEqual((rows[0].raw as Record<string, unknown>).fingerprint, { tz: "UTC" });
  assert.equal((rows[1].raw as Record<string, unknown>).fingerprint, undefined);
});

test("a browser agent on a cloud network keeps its full IP", () => {
  const batch: SnippetBatch = { kind: "snippet", key: "pk_abcdefghijklmnopqrstuvwx", score: 90, agentHint: null, events: [{ type: "pageview", t: NOW.getTime(), path: "/", data: {} }] };
  const [row] = enrichSnippetBatch(batch, { ip: "20.1.2.3", userAgent: "Mozilla/5.0" }, ctx);
  assert.equal(row.ip, "20.1.2.3");
  assert.equal(row.agent, "Unknown browser agent");
});

test("a 50-event batch against a hostile robots.txt with distinct long paths enriches in under 250 ms", () => {
  const pattern = `/${"a".repeat(250)}*${"a".repeat(250)}b`;
  const robots = parseRobots(`User-agent: *\n${`Disallow: ${pattern}\n`.repeat(2000)}`);
  const hostile: EnrichContext = { ...ctx, site: { ...ctx.site, robots } };
  const hits = Array.from({ length: 50 }, (_, i) => hit("GPTBot/1.2", "20.171.206.5", `/${"a".repeat(2040)}${String(i).padStart(7, "0")}`));
  const start = performance.now();
  const rows = enrichServerBatch(server(...hits), hostile);
  const elapsed = performance.now() - start;
  assert.equal(rows.length, 50);
  assert.ok(elapsed < 250, `took ${elapsed.toFixed(1)}ms`);
});

test("robots is evaluated once per token and path within a batch", () => {
  let calls = 0;
  const rules = [{ allow: false, pattern: "/private" }];
  const counting = [{ agents: ["gptbot"], get rules() { calls++; return rules; } }];
  const memo: EnrichContext = { ...ctx, site: { ...ctx.site, robots: counting } };
  const rows = enrichServerBatch(server(...Array.from({ length: 10 }, () => hit("GPTBot/1.2", "20.171.206.5", "/private/x"))), memo);
  assert.deepEqual(rows.map((r) => r.robotsAllowed), Array(10).fill(false));
  assert.equal(calls, 1);
});

test("clampTs replaces timestamps outside one hour back to five minutes ahead", () => {
  assert.equal(clampTs(NOW.getTime() - 30 * 60_000, NOW).getTime(), NOW.getTime() - 30 * 60_000);
  assert.equal(clampTs(NOW.getTime() - 2 * 3_600_000, NOW).getTime(), NOW.getTime());
  assert.equal(clampTs(NOW.getTime() + 10 * 60_000, NOW).getTime(), NOW.getTime());
  assert.equal(clampTs(Math.floor(NOW.getTime() / 1000), NOW).getTime(), NOW.getTime(), "seconds instead of ms");
});
