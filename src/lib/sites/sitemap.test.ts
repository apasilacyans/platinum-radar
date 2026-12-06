// src/lib/sites/sitemap.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { blindSpots, parseSitemap } from "./sitemap";

const NOW = new Date();
const publicDns = async () => ["93.184.215.14"];

const urlset = (...locs: string[]) =>
  `<?xml version="1.0"?><urlset>${locs.map((l) => `<url><loc>${l}</loc></url>`).join("")}</urlset>`;

test("a urlset yields its locs as pages and no children", () => {
  const out = parseSitemap(urlset("https://example.com/a", " https://example.com/b/c "));
  assert.deepEqual(out, { pages: ["https://example.com/a", "https://example.com/b/c"], children: [] });
  assert.deepEqual(new URL(out.pages[1]).pathname, "/b/c");
});

test("a sitemapindex yields child sitemaps and no pages", () => {
  const xml = `<sitemapindex><sitemap><loc>https://example.com/s1.xml</loc></sitemap><sitemap><loc>https://example.com/s2.xml</loc></sitemap></sitemapindex>`;
  assert.deepEqual(parseSitemap(xml), {
    pages: [],
    children: ["https://example.com/s1.xml", "https://example.com/s2.xml"],
  });
});

test("the parser stops at 500 locs", () => {
  const locs = Array.from({ length: 700 }, (_, i) => `https://example.com/p${i}`);
  const out = parseSitemap(urlset(...locs));
  assert.equal(out.pages.length, 500);
  assert.equal(out.pages[499], "https://example.com/p499");
});

test("a private host is unreadable and nothing is fetched", async () => {
  let calls = 0;
  const fake = async () => {
    calls++;
    return new Response(urlset("https://example.com/x"));
  };
  const out = await blindSpots("example.com", new Set(), fake, async () => ["127.0.0.1"], NOW);
  assert.deepEqual(out, { error: "unreadable" });
  assert.equal(calls, 0);
});

test("a failed fetch is unreadable", async () => {
  const notFound = await blindSpots("example.com", new Set(), async () => new Response("", { status: 404 }), publicDns, NOW);
  assert.deepEqual(notFound, { error: "unreadable" });
  const thrown = await blindSpots(
    "example.com",
    new Set(),
    async () => {
      throw new Error("down");
    },
    publicDns,
    NOW,
  );
  assert.deepEqual(thrown, { error: "unreadable" });
});

test("sitemap URLs that are already known are not blind spots", async () => {
  const fake = async () => new Response(urlset("https://example.com/secret"));
  assert.deepEqual(await blindSpots("example.com", new Set(["/secret"]), fake, publicDns, NOW), { paths: [] });

  const two = async () => new Response(urlset("https://example.com/secret", "https://example.com/missing"));
  assert.deepEqual(await blindSpots("example.com", new Set(["/secret"]), two, publicDns, NOW), { paths: ["/missing"] });
});

test("same-site children are followed and other hosts are ignored", async () => {
  const seen: string[] = [];
  const fake = async (url: string) => {
    seen.push(url);
    if (url === "https://example.com/sitemap.xml")
      return new Response(
        `<sitemapindex><sitemap><loc>https://example.com/s1.xml</loc></sitemap><sitemap><loc>https://evil.test/s2.xml</loc></sitemap></sitemapindex>`,
      );
    if (url === "https://example.com/s1.xml")
      return new Response(urlset("https://example.com/in", "https://evil.test/out"));
    return new Response("", { status: 404 });
  };
  assert.deepEqual(await blindSpots("example.com", new Set(), fake, publicDns, NOW), { paths: ["/in"] });
  assert.deepEqual(seen, ["https://example.com/sitemap.xml", "https://example.com/s1.xml"]);
});

const indexWithOneChild = `<sitemapindex><sitemap><loc>https://example.com/s1.xml</loc></sitemap></sitemapindex>`;

test("a historical now does not by itself skip children", async () => {
  const seen: string[] = [];
  const fake = async (url: string) => {
    seen.push(url);
    return url.endsWith("/sitemap.xml") ? new Response(indexWithOneChild) : new Response(urlset("https://example.com/in"));
  };
  const pinned = new Date("2026-12-04T12:00:00Z");
  const out = await blindSpots("example.com", new Set(), fake, publicDns, pinned);
  assert.deepEqual(out, { paths: ["/in"] });
  assert.deepEqual(seen, ["https://example.com/sitemap.xml", "https://example.com/s1.xml"]);
});

test("a deadline that has already passed stops following children but still reads the root", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-05T12:00:00Z") });
  const seen: string[] = [];
  const fake = async (url: string) => {
    seen.push(url);
    // Reading the root spends the whole 6 second budget.
    t.mock.timers.tick(6_000);
    return new Response(indexWithOneChild);
  };
  const out = await blindSpots("example.com", new Set(), fake, publicDns, new Date());
  assert.deepEqual(out, { paths: [] });
  assert.deepEqual(seen, ["https://example.com/sitemap.xml"]);
});

test("page collection stops at 500 URLs across sitemaps", async () => {
  const fake = async (url: string) => {
    if (url.endsWith("/sitemap.xml"))
      return new Response(
        `<sitemapindex><sitemap><loc>https://example.com/s1.xml</loc></sitemap><sitemap><loc>https://example.com/s2.xml</loc></sitemap></sitemapindex>`,
      );
    const base = url.includes("s1") ? 0 : 1000;
    return new Response(urlset(...Array.from({ length: 400 }, (_, i) => `https://example.com/p${base + i}`)));
  };
  const out = await blindSpots("example.com", new Set(), fake, publicDns, NOW);
  assert.ok("paths" in out);
  assert.equal(out.paths.length, 500);
});
