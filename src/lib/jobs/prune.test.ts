// src/lib/jobs/prune.test.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";

const script = path.join(process.cwd(), "scripts/prune-dumps.sh");

function prune(names: string[], keep = 14): string[] {
  const child = spawnSync("sh", [script], {
    input: names.join("\n"),
    encoding: "utf8",
    env: { ...process.env, KEEP: String(keep) },
  });
  assert.equal(child.status, 0, child.stderr);
  return child.stdout.split("\n").filter(Boolean);
}

test("fourteen dumps stay and the older ones are named for deletion", () => {
  const names = Array.from({ length: 16 }, (_, i) => `radar-202601${String(i + 1).padStart(2, "0")}.dump`);
  assert.deepEqual(prune(names), ["radar-20260101.dump", "radar-20260102.dump"]);
});

test("fewer than fourteen dumps deletes nothing", () => {
  assert.deepEqual(prune(["radar-20260102.dump", "radar-20260101.dump"], 14), []);
});
