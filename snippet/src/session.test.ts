// snippet/src/session.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSession, WATCH_MS, type SessionOptions } from "./session";
import type { RadarEvent } from "./types";

function setup(overrides: Partial<SessionOptions> = {}) {
  const sent: Record<string, unknown>[] = [];
  let timer: { fn: () => void; ms: number } | null = null;
  let fingerprintCalls = 0;
  const session = createSession({
    config: { endpoint: "https://radar.test/api/collect", threshold: 70, aiReferrals: true, humanAnalytics: false },
    key: "pk_test",
    staticScore: 0,
    agentHint: null,
    fingerprint: () => {
      fingerprintCalls++;
      return { tz: "UTC" };
    },
    signals: { webdriver: false },
    aiSource: null,
    landingPath: "/menu",
    send: (body) => sent.push(JSON.parse(body)),
    setTimer: (fn, ms) => {
      timer = { fn, ms };
    },
    human: null,
    ...overrides,
  });
  return { session, sent, fireTimer: () => timer?.fn(), timerMs: () => timer?.ms, fingerprintCalls: () => fingerprintCalls };
}

const ev = (i = 0): RadarEvent => ({ type: "pageview", t: i, path: "/", data: {} });

test("a high static score sends right away, fingerprint only in the first batch", () => {
  const { session, sent } = setup({ staticScore: 100 });
  assert.equal(session.state(), "agent");
  session.push(ev());
  session.flush();
  session.push(ev(1));
  session.flush();
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0].fingerprint, { tz: "UTC" });
  assert.equal(sent[1].fingerprint, undefined);
  assert.equal(sent[0].kind, "snippet");
});

test("while watching nothing is sent; crossing the threshold sends the buffer", () => {
  const { session, sent } = setup({ staticScore: 50 });
  session.push(ev());
  session.flush();
  assert.equal(sent.length, 0);
  session.updateBehaviour(25, { clickWithoutPointer: true });
  assert.equal(session.state(), "agent");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].score, 75);
  assert.deepEqual(sent[0].signals, { webdriver: false, clickWithoutPointer: true });
});

test("a human sends nothing and the fingerprint is never computed", () => {
  const { session, sent, fireTimer, timerMs, fingerprintCalls } = setup();
  assert.equal(timerMs(), WATCH_MS);
  session.push(ev());
  fireTimer();
  session.push(ev(1));
  session.end();
  assert.equal(session.state(), "human");
  assert.equal(sent.length, 0);
  assert.equal(fingerprintCalls(), 0);
});

test("a human from an AI answer sends exactly one ai_referral and nothing else", () => {
  const { session, sent, fireTimer } = setup({ aiSource: "chatgpt" });
  session.push(ev());
  fireTimer();
  session.end();
  assert.deepEqual(sent, [{ kind: "ai_referral", key: "pk_test", source: "chatgpt", path: "/menu" }]);
});

test("leaving before the 20 seconds is treated as human", () => {
  const { session, sent } = setup({ aiSource: "perplexity" });
  session.end();
  assert.equal(session.state(), "human");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].kind, "ai_referral");
});

test("a late score increase after the human decision stays human", () => {
  const { session, sent, fireTimer } = setup({ staticScore: 50 });
  session.push(ev());
  fireTimer();
  session.updateBehaviour(50, { untrusted: true });
  session.push(ev(1));
  session.flush();
  session.end();
  assert.equal(session.state(), "human");
  assert.equal(sent.length, 0);
});

test("AI referrals switched off send nothing", () => {
  const { sent, fireTimer } = setup({ aiSource: "chatgpt", config: { endpoint: "x", threshold: 70, aiReferrals: false, humanAnalytics: false } });
  fireTimer();
  assert.equal(sent.length, 0);
});

test("batches split at 50 events and the buffer stops at 200", () => {
  const { session, sent } = setup({ staticScore: 50 });
  for (let i = 0; i < 250; i++) session.push(ev(i));
  session.updateBehaviour(30, {});
  assert.deepEqual(sent.map((b) => (b.events as unknown[]).length), [50, 50, 50, 50]);
});

test("a human sends a page view on load and the leave only when the page hides", () => {
  let engaged = 4;
  const { session, sent, fireTimer } = setup({
    config: { endpoint: "https://radar.test/api/collect", threshold: 70, aiReferrals: true, humanAnalytics: true },
    aiSource: "chatgpt",
    human: {
      viewId: "a".repeat(32),
      path: "/menu",
      referrerHost: "chatgpt.com",
      utmSource: "chatgpt",
      utmMedium: null,
      utmCampaign: null,
      engagedSeconds: () => engaged,
    },
  });
  assert.equal(session.state(), "watching");
  assert.equal(sent[0].kind, "human_pageview");
  assert.equal(JSON.stringify(sent[0]).includes("fingerprint"), false);
  fireTimer();
  assert.deepEqual(
    sent.map((body) => body.kind),
    ["human_pageview", "ai_referral"],
  );
  engaged = 37;
  session.end();
  assert.deepEqual(
    sent.map((body) => body.kind),
    ["human_pageview", "ai_referral", "human_leave"],
  );
  assert.equal(sent[2].verdict, "human");
  assert.equal(sent[2].engagedSeconds, 37);
  session.end();
  assert.equal(sent.length, 3);
});

test("hiding the page during the watch still sends the leave and the due referral", () => {
  const { session, sent } = setup({
    config: { endpoint: "https://radar.test/api/collect", threshold: 70, aiReferrals: true, humanAnalytics: true },
    aiSource: "chatgpt",
    human: {
      viewId: "b".repeat(32),
      path: "/menu",
      referrerHost: null,
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
      engagedSeconds: () => 6,
    },
  });
  session.end();
  assert.deepEqual(
    sent.map((body) => body.kind),
    ["human_pageview", "ai_referral", "human_leave"],
  );
  assert.equal(sent[2].verdict, "human");
  assert.equal(sent[2].engagedSeconds, 6);
  session.end();
  assert.equal(sent.length, 3);
});

test("a score already over the threshold sends no human beacon", () => {
  const { sent } = setup({
    staticScore: 100,
    config: { endpoint: "https://radar.test/api/collect", threshold: 70, aiReferrals: false, humanAnalytics: true },
    human: {
      viewId: "a".repeat(32),
      path: "/",
      referrerHost: null,
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
      engagedSeconds: () => 1,
    },
  });
  assert.equal(sent.length, 0);
});

test("crossing the threshold sends an agent leave and then the agent batch", () => {
  const { session, sent } = setup({
    staticScore: 50,
    config: { endpoint: "https://radar.test/api/collect", threshold: 70, aiReferrals: false, humanAnalytics: true },
    human: {
      viewId: "a".repeat(32),
      path: "/",
      referrerHost: null,
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
      engagedSeconds: () => 8,
    },
  });
  session.push(ev());
  session.updateBehaviour(25, { clickWithoutPointer: true });
  assert.deepEqual(
    sent.map((body) => body.kind),
    ["human_pageview", "human_leave", "snippet"],
  );
  assert.equal(sent[1].verdict, "agent");
});
