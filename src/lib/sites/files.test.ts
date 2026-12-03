// src/lib/sites/files.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchSiteFiles } from "./files";

const NOW = new Date("2026-12-02T15:00:00Z");

test("stores robots.txt and same-site llms links", async () => {
  const fake = async (url: string) => {
    if (url === "https://example.com/robots.txt") return new Response("User-agent: *\nDisallow: /admin");
    if (url === "https://example.com/llms.txt") return new Response("- [Pricing](/llms-pricing.txt)");
    return new Response("", { status: 404 });
  };
  assert.deepEqual(await fetchSiteFiles("example.com", fake, NOW), {
    robotsTxt: "User-agent: *\nDisallow: /admin",
    robotsFetchedAt: NOW,
    llmsPaths: ["/llms-pricing.txt"],
  });
});

test("a 404 robots.txt means allow all; a network failure means unknown", async () => {
  const notFound = await fetchSiteFiles("example.com", async () => new Response("", { status: 404 }), NOW);
  assert.equal(notFound.robotsTxt, "");
  assert.equal(notFound.robotsFetchedAt, NOW);

  const down = await fetchSiteFiles("example.com", async () => {
    throw new Error("ECONNREFUSED");
  }, NOW);
  assert.deepEqual(down, { robotsTxt: null, robotsFetchedAt: null, llmsPaths: [] });
});
