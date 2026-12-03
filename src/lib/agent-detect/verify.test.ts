// src/lib/agent-detect/verify.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { identifyAgent } from "./classify";
import { buildRangeIndex } from "./ranges";
import { verifyServerHit } from "./verify";

const ranges = buildRangeIndex([
  { agent: "GPTBot", cidr: "20.171.206.0/24" },
  { agent: "GPTBot", cidr: "2a01:4ff:1::/48" },
  { agent: "GPTBot", cidr: "not-a-cidr" },
]);
const gptbot = identifyAgent("GPTBot/1.2");
const amazonbot = identifyAgent("Amazonbot/0.1");
const claudeUser = identifyAgent("Claude-User/1.0");

test("an IP inside the published range is verified", () => {
  assert.equal(verifyServerHit(gptbot, "20.171.206.5", ranges), "verified");
  assert.equal(verifyServerHit(gptbot, "2a01:4ff:1:5::9", ranges), "verified");
});

test("an IPv4-mapped IPv6 inside the range is verified", () => {
  assert.equal(verifyServerHit(gptbot, "::ffff:20.171.206.5", ranges), "verified");
});

test("an IP outside the published range is spoofed", () => {
  assert.equal(verifyServerHit(gptbot, "81.17.42.9", ranges), "spoofed");
});

test("agents without a published list are unverified", () => {
  assert.equal(verifyServerHit(amazonbot, "81.17.42.9", ranges), "unverified");
});

test("a listed agent whose list never loaded is unverified, not spoofed", () => {
  assert.equal(verifyServerHit(claudeUser, "81.17.42.9", ranges), "unverified");
});

test("no agent or no usable IP is unverified", () => {
  assert.equal(verifyServerHit(null, "20.171.206.5", ranges), "unverified");
  assert.equal(verifyServerHit(gptbot, null, ranges), "unverified");
  assert.equal(verifyServerHit(gptbot, "garbage", ranges), "unverified");
});

test("containsAny finds an IP in any agent's ranges", () => {
  assert.equal(ranges.containsAny("20.171.206.5"), true);
  assert.equal(ranges.containsAny("81.17.42.9"), false);
});
