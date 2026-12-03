// src/lib/agent-detect/hosting.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { isHostingNetwork, storableIp } from "./hosting";

test("big cloud ASNs are hosting networks", () => {
  assert.equal(isHostingNetwork({ asn: 16509, org: "AMAZON-02", country: "US" }), true);
  assert.equal(isHostingNetwork({ asn: 24940, org: "HETZNER-AS", country: "DE" }), true);
});

test("an org name that says hosting counts", () => {
  assert.equal(isHostingNetwork({ asn: 99999, org: "Example Cloud Hosting Ltd", country: "GB" }), true);
});

test("home ISPs and unknown networks do not", () => {
  assert.equal(isHostingNetwork({ asn: 3320, org: "DTAG Internet service provider operations", country: "DE" }), false);
  assert.equal(isHostingNetwork(null), false);
});

test("storableIp keeps or truncates", () => {
  assert.equal(storableIp("81.17.42.9", true), "81.17.42.9");
  assert.equal(storableIp("81.17.42.9", false), "81.17.42.0/24");
  assert.equal(storableIp("2001:db8:1:2::1", false), "2001:db8:1::/48");
  assert.equal(storableIp("nope", true), null);
});
