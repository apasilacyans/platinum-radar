// src/lib/agent-detect/ip-lists.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchAgentRanges, parsePrefixList } from "./ip-lists";

const list = (...cidrs: string[]) => ({
  creationTime: "2026-12-01T00:00:00Z",
  prefixes: cidrs.map((c) => (c.includes(":") ? { ipv6Prefix: c } : { ipv4Prefix: c })),
});

test("parses IPv4 and IPv6 prefixes and drops junk", () => {
  const json = { prefixes: [{ ipv4Prefix: "20.171.206.0/24" }, { ipv6Prefix: "2001:db8::/32" }, { ipv4Prefix: "nope" }, {}, null] };
  assert.deepEqual(parsePrefixList(json), ["20.171.206.0/24", "2001:db8::/32"]);
});

test("drops prefixes wider than IPv4 /8 or IPv6 /16", () => {
  const json = list("0.0.0.0/0", "20.0.0.0/7", "20.0.0.0/8", "::/0", "2001::/15", "2001::/16");
  assert.deepEqual(parsePrefixList(json), ["20.0.0.0/8", "2001::/16"]);
});

test("rejects something that is not a prefix list", () => {
  assert.throws(() => parsePrefixList({ hello: 1 }));
  assert.throws(() => parsePrefixList(null));
});

test("fetches each URL once and reports agents whose list failed", async () => {
  const calls: string[] = [];
  const fake = async (url: string) => {
    calls.push(url);
    if (url === "https://openai.com/gptbot.json") return Response.json(list("20.171.206.0/24"));
    if (url === "https://claude.com/crawling/bots.json") return Response.json(list("216.73.216.0/22"));
    if (url === "https://www.bing.com/toolbox/bingbot.json") return Response.json(list());
    return new Response("not found", { status: 404 });
  };
  const { rows, failed } = await fetchAgentRanges(fake);

  assert.equal(calls.filter((u) => u === "https://claude.com/crawling/bots.json").length, 1);
  assert.deepEqual(rows.filter((r) => r.agent === "GPTBot"), [{ agent: "GPTBot", cidr: "20.171.206.0/24" }]);
  assert.deepEqual(
    rows.filter((r) => r.agent === "Claude-User").map((r) => r.cidr),
    ["216.73.216.0/22", "160.79.104.0/21", "153.61.208.0/20"],
  );
  assert.ok(failed.includes("OAI-SearchBot"));
  assert.ok(failed.includes("bingbot"), "an empty list counts as a failure");
  assert.ok(!failed.includes("Amazonbot"), "agents without lists are skipped, not failed");
});
