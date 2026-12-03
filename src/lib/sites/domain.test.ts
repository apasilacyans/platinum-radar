// src/lib/sites/domain.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeDomain, originMatchesDomain } from "./domain";

test("normalizes what people type", () => {
  assert.equal(normalizeDomain("https://WWW.Example.com/path?x=1"), "example.com");
  assert.equal(normalizeDomain("example.com."), "example.com");
  assert.equal(normalizeDomain(" shop.example.co.uk "), "shop.example.co.uk");
  assert.equal(normalizeDomain("localhost"), "localhost");
});

test("rejects IPs and nonsense", () => {
  for (const bad of ["", "192.168.1.1", "[::1]", "not a domain", "http://", "example"]) {
    assert.equal(normalizeDomain(bad), null, bad);
  }
});

test("accepts the site, www, and subdomains as origins", () => {
  assert.equal(originMatchesDomain("https://example.com", "example.com"), true);
  assert.equal(originMatchesDomain("https://www.example.com", "example.com"), true);
  assert.equal(originMatchesDomain("https://shop.example.com:8443", "example.com"), true);
});

test("rejects lookalikes and missing origins", () => {
  assert.equal(originMatchesDomain("https://evil-example.com", "example.com"), false);
  assert.equal(originMatchesDomain("https://example.com.evil.io", "example.com"), false);
  assert.equal(originMatchesDomain("null", "example.com"), false);
  assert.equal(originMatchesDomain(null, "example.com"), false);
});
