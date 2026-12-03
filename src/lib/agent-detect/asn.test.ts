// src/lib/agent-detect/asn.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { loadAsnLookup, NO_ASN, parseAsnTsv } from "./asn";

const TSV = [
  "1.0.0.0\t1.0.0.255\t13335\tUS\tCLOUDFLARENET",
  "1.0.1.0\t1.0.3.255\t0\tNone\tNot routed",
  "20.0.0.0\t20.255.255.255\t8075\tUS\tMICROSOFT-CORP-MSN-AS-BLOCK",
  "81.17.0.0\t81.17.63.255\t3320\tDE\tDTAG Internet service provider operations",
  "2001:db8::\t2001:db8:ffff:ffff:ffff:ffff:ffff:ffff\t64500\tFI\tEXAMPLE-V6",
  "",
].join("\n");

test("looks up IPv4 ranges", () => {
  const lookup = parseAsnTsv(TSV);
  assert.deepEqual(lookup("20.171.206.5"), { asn: 8075, org: "MICROSOFT-CORP-MSN-AS-BLOCK", country: "US" });
  assert.deepEqual(lookup("81.17.42.9"), { asn: 3320, org: "DTAG Internet service provider operations", country: "DE" });
  assert.equal(lookup("1.0.0.0")?.asn, 13335);
  assert.equal(lookup("1.0.0.255")?.asn, 13335);
});

test("not-routed rows and gaps return null", () => {
  const lookup = parseAsnTsv(TSV);
  assert.equal(lookup("1.0.2.1"), null);
  assert.equal(lookup("9.9.9.9"), null);
});

test("looks up IPv6 and IPv4-mapped addresses", () => {
  const lookup = parseAsnTsv(TSV);
  assert.equal(lookup("2001:db8:1::1")?.asn, 64500);
  assert.equal(lookup("::ffff:20.1.1.1")?.asn, 8075);
  assert.equal(lookup("garbage"), null);
});

test("loads a fresh cached file without downloading", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "radar-asn-"));
  await writeFile(path.join(dir, "ip2asn-combined.tsv.gz"), gzipSync(TSV));
  const lookup = await loadAsnLookup(dir, {
    fetchImpl: async () => {
      throw new Error("must not download");
    },
  });
  assert.equal(lookup("20.1.1.1")?.asn, 8075);
});

test("returns NO_ASN when there is no file and the download fails", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "radar-asn-"));
  const lookup = await loadAsnLookup(dir, { fetchImpl: async () => new Response("", { status: 503 }) });
  assert.equal(lookup, NO_ASN);
});
