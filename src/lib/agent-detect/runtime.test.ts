// src/lib/agent-detect/runtime.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";

// Next compiles instrumentation and route handlers into separate bundles, each with its own copy
// of this module. A fresh require of the source stands in for the second copy.
const load = createRequire(__filename);
function freshCopy(): typeof import("./runtime") {
  delete load.cache[load.resolve("./runtime")];
  return load("./runtime");
}

test("two copies of the runtime module share one ASN load", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "radar-runtime-"));
  await writeFile(path.join(dir, "ip2asn-combined.tsv.gz"), gzipSync("20.0.0.0\t20.255.255.255\t8075\tUS\tMICROSOFT\n"));
  const instrumentation = freshCopy();
  const route = freshCopy();
  assert.notEqual(instrumentation, route);
  const first = instrumentation.startAsnLoad(dir);
  assert.equal(route.startAsnLoad(dir), first, "the route copy reuses the in-flight load");
  await first;
  assert.equal(route.currentAsnLookup()("20.1.1.1")?.asn, 8075);
  assert.equal(route.currentAsnLookup(), instrumentation.currentAsnLookup());
});
