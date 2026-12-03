// src/lib/agent-detect/ip.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeIp, truncateIp } from "./ip";

test("IPv4 is truncated to /24", () => {
  assert.equal(truncateIp("81.17.42.199"), "81.17.42.0/24");
});

test("IPv6 is truncated to /48", () => {
  assert.equal(truncateIp("2001:db8:1:2:3::1"), "2001:db8:1::/48");
});

test("IPv4-mapped IPv6 is treated as IPv4", () => {
  assert.equal(normalizeIp("::ffff:81.17.42.199"), "81.17.42.199");
  assert.equal(truncateIp("::ffff:81.17.42.199"), "81.17.42.0/24");
});

test("bracketed IPv6 and whitespace are accepted", () => {
  assert.equal(normalizeIp(" [2001:db8::1] "), "2001:db8::1");
});

test("garbage is rejected", () => {
  for (const bad of ["", "1", "999.1.1.1", "example.com", "1.2.3", null, undefined]) {
    assert.equal(normalizeIp(bad), null, String(bad));
  }
  assert.equal(truncateIp("nope"), null);
});
