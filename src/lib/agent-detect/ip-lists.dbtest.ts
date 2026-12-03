// src/lib/agent-detect/ip-lists.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { freshTestDb } from "@/test/db";
import { loadRangeIndex, refreshIpRanges } from "./ip-lists";

let db: Db;
let pool: Pool;
before(async () => ({ db, pool } = await freshTestDb()));
after(() => pool.end());

const ok = (cidr: string) => async () => Response.json({ prefixes: [{ ipv4Prefix: cidr }] });

test("a failed refresh keeps the previous ranges for that agent", async () => {
  await refreshIpRanges(db, ok("20.171.206.0/24"));
  let index = await loadRangeIndex(db);
  assert.equal(index.contains("GPTBot", "20.171.206.5"), true);

  const gptbotDown = async (url: string) =>
    url === "https://openai.com/gptbot.json" ? new Response("", { status: 500 }) : Response.json({ prefixes: [{ ipv4Prefix: "1.1.1.0/24" }] });
  const result = await refreshIpRanges(db, gptbotDown);

  assert.ok(result.failed.includes("GPTBot"));
  index = await loadRangeIndex(db);
  assert.equal(index.contains("GPTBot", "20.171.206.5"), true, "old GPTBot range kept");
  assert.equal(index.contains("OAI-SearchBot", "1.1.1.9"), true, "other agents updated");
  assert.equal(index.contains("OAI-SearchBot", "20.171.206.5"), false, "old OAI-SearchBot range replaced");
});
