// src/lib/agent-detect/asn.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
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

test("returns NO_ASN when there is no file and the download fails", async (t) => {
  t.mock.method(console, "warn", () => {});
  const dir = await mkdtemp(path.join(tmpdir(), "radar-asn-"));
  const lookup = await loadAsnLookup(dir, { fetchImpl: async () => new Response("", { status: 503 }) });
  assert.equal(lookup, NO_ASN);
});

test("an IP below the first range returns null", () => {
  assert.equal(parseAsnTsv(TSV)("0.0.0.1"), null);
});

const NEW_TSV = "20.0.0.0\t20.255.255.255\t64501\tUS\tNEW-OWNER\n";
const STALE_NOW = new Date(Date.now() + 9 * 24 * 60 * 60 * 1000);

async function cacheDir(contents: Buffer) {
  const dir = await mkdtemp(path.join(tmpdir(), "radar-asn-"));
  const file = path.join(dir, "ip2asn-combined.tsv.gz");
  await writeFile(file, contents);
  return { dir, file };
}

test("a cache file older than 8 days is replaced by a fresh download", async () => {
  const { dir, file } = await cacheDir(gzipSync(TSV));
  const lookup = await loadAsnLookup(dir, {
    now: STALE_NOW,
    fetchImpl: async () => new Response(gzipSync(NEW_TSV)),
  });
  assert.equal(lookup("20.1.1.1")?.asn, 64501);
  assert.deepEqual(await readFile(file), gzipSync(NEW_TSV));
});

test("a stale cache is used when the download throws", async (t) => {
  t.mock.method(console, "warn", () => {});
  const { dir } = await cacheDir(gzipSync(TSV));
  const lookup = await loadAsnLookup(dir, {
    now: STALE_NOW,
    fetchImpl: async () => {
      throw new Error("network down");
    },
  });
  assert.equal(lookup("20.1.1.1")?.asn, 8075);
});

test("a 200 response with a garbage body keeps the stale cache", async (t) => {
  t.mock.method(console, "warn", () => {});
  const original = gzipSync(TSV);
  for (const body of ["<html>oops</html>", gzipSync(""), gzipSync("not\ta\tdataset")]) {
    const { dir, file } = await cacheDir(original);
    const lookup = await loadAsnLookup(dir, { now: STALE_NOW, fetchImpl: async () => new Response(body) });
    assert.equal(lookup("20.1.1.1")?.asn, 8075);
    assert.deepEqual(await readFile(file), original);
  }
});

test("a corrupt fresh cache triggers a download", async () => {
  const { dir } = await cacheDir(Buffer.from("not gzip"));
  const lookup = await loadAsnLookup(dir, { fetchImpl: async () => new Response(gzipSync(NEW_TSV)) });
  assert.equal(lookup("20.1.1.1")?.asn, 64501);
});

test("a leftover temp path from another process does not break the download", async (t) => {
  t.mock.method(console, "warn", () => {});
  const dir = await mkdtemp(path.join(tmpdir(), "radar-asn-"));
  const file = path.join(dir, "ip2asn-combined.tsv.gz");
  await mkdir(`${file}.tmp`);
  const lookup = await loadAsnLookup(dir, { fetchImpl: async () => new Response(gzipSync(NEW_TSV)) });
  assert.equal(lookup("20.1.1.1")?.asn, 64501);
  assert.deepEqual(await readFile(file), gzipSync(NEW_TSV));
});

test("two concurrent downloads both succeed and leave no temp files", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "radar-asn-"));
  const fetchImpl = async () => new Response(gzipSync(NEW_TSV));
  const [a, b] = await Promise.all([loadAsnLookup(dir, { fetchImpl }), loadAsnLookup(dir, { fetchImpl })]);
  assert.equal(a("20.1.1.1")?.asn, 64501);
  assert.equal(b("20.1.1.1")?.asn, 64501);
  assert.deepEqual(await readdir(dir), ["ip2asn-combined.tsv.gz"]);
});
