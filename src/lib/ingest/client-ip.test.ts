// src/lib/ingest/client-ip.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { clientIp, rateLimitKey } from "./client-ip";

const h = (init: Record<string, string>) => new Headers(init);

test("the first X-Forwarded-For entry wins", () => {
  assert.equal(clientIp(h({ "x-forwarded-for": " 81.17.42.9 , 10.0.0.1" })), "81.17.42.9");
});

test("the first valid entry wins when earlier entries are garbage", () => {
  assert.equal(clientIp(h({ "x-forwarded-for": "unknown, , 81.17.42.9, 10.0.0.1", "x-real-ip": "2001:db8::1" })), "81.17.42.9");
});

test("garbage falls back to X-Real-IP, then to null", () => {
  assert.equal(clientIp(h({ "x-forwarded-for": "unknown", "x-real-ip": "2001:db8::1" })), "2001:db8::1");
  assert.equal(clientIp(h({ "x-forwarded-for": "unknown, 999.1.1.1, ,", "x-real-ip": "garbage" })), null);
  assert.equal(clientIp(h({ "x-forwarded-for": "unknown" })), null);
  assert.equal(clientIp(h({})), null);
});

test("IPv4-mapped addresses come out as IPv4", () => {
  assert.equal(clientIp(h({ "x-forwarded-for": "::ffff:81.17.42.9" })), "81.17.42.9");
});

test("a port after the address is stripped", () => {
  assert.equal(clientIp(h({ "x-forwarded-for": "1.2.3.4:5678, 10.0.0.1" })), "1.2.3.4");
  assert.equal(clientIp(h({ "x-forwarded-for": "[2001:db8::1]:443" })), "2001:db8::1");
  assert.equal(clientIp(h({ "x-forwarded-for": "[2001:db8::1]" })), "2001:db8::1");
  assert.equal(clientIp(h({ "x-real-ip": "81.17.42.9:80" })), "81.17.42.9");
  assert.equal(clientIp(h({ "x-forwarded-for": "2001:db8::1:443" })), "2001:db8::1:443", "bare IPv6 is not cut at its last colon");
});

test("rate-limit keys group IPv6 by /64 and keep IPv4 whole", () => {
  assert.equal(rateLimitKey("81.17.42.9"), "81.17.42.9");
  assert.equal(rateLimitKey("81.17.42.10"), "81.17.42.10");
  assert.equal(rateLimitKey("2001:db8:1:2:aaaa::1"), "2001:db8:1:2::/64");
  assert.equal(rateLimitKey("2001:0db8:0001:0002:ffff:ffff:ffff:ffff"), "2001:db8:1:2::/64");
  assert.notEqual(rateLimitKey("2001:db8:1:3::1"), rateLimitKey("2001:db8:1:2::1"));
  assert.equal(rateLimitKey("::ffff:81.17.42.9"), "81.17.42.9");
  assert.equal(rateLimitKey(null), null);
});
