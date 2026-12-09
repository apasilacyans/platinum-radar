// src/lib/jobs/run.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { runIsolated } from "./run";

test("one job throwing does not stop the next job", async () => {
  const ran: string[] = [];
  await runIsolated(["salt", "email"], async (id) => {
    ran.push(id);
    if (id === "salt") throw new Error("salt down");
  });
  assert.deepEqual(ran, ["salt", "email"]);
});
