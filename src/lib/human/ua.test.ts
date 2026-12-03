// src/lib/human/ua.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseUserAgent } from "./ua";

test("parses the common families and nothing else", () => {
  assert.deepEqual(parseUserAgent("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36"), {
    device: "desktop",
    browser: "chrome",
    os: "windows",
  });
  assert.equal(parseUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile Safari/604.1").device, "mobile");
  assert.equal(parseUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile Safari/604.1").os, "ios");
  assert.equal(parseUserAgent("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) Version/17.0 Mobile Safari/604.1").device, "tablet");
  assert.equal(parseUserAgent("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36").os, "android");
  assert.equal(parseUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15").browser, "safari");
  assert.equal(parseUserAgent("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0").browser, "edge");
  assert.equal(parseUserAgent("Mozilla/5.0 (X11; Linux x86_64; rv:120.0) Gecko/20100101 Firefox/120.0").browser, "firefox");
  assert.deepEqual(parseUserAgent(""), { device: "other", browser: "other", os: "other" });
  assert.deepEqual(parseUserAgent(null), { device: "other", browser: "other", os: "other" });
  assert.deepEqual(parseUserAgent("curl/8.4.0"), { device: "other", browser: "other", os: "other" });
});
