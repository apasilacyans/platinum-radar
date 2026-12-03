// src/lib/sites/files.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchSiteFiles } from "./files";

const NOW = new Date("2026-12-02T15:00:00Z");
const DOWN = { robotsTxt: null, robotsFetchedAt: null, llmsPaths: [] };

const publicDns = async () => ["93.184.215.14"];
const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });

test("stores robots.txt and same-site llms links", async () => {
  const fake = async (url: string) => {
    if (url === "https://example.com/robots.txt") return new Response("User-agent: *\nDisallow: /admin");
    if (url === "https://example.com/llms.txt") return new Response("- [Pricing](/llms-pricing.txt)");
    return new Response("", { status: 404 });
  };
  assert.deepEqual(await fetchSiteFiles("example.com", fake, NOW, publicDns), {
    robotsTxt: "User-agent: *\nDisallow: /admin",
    robotsFetchedAt: NOW,
    llmsPaths: ["/llms-pricing.txt"],
  });
});

test("a 404 robots.txt means allow all; a network failure means unknown", async () => {
  const notFound = await fetchSiteFiles("example.com", async () => new Response("", { status: 404 }), NOW, publicDns);
  assert.equal(notFound.robotsTxt, "");
  assert.equal(notFound.robotsFetchedAt, NOW);

  const down = await fetchSiteFiles("example.com", async () => {
    throw new Error("ECONNREFUSED");
  }, NOW, publicDns);
  assert.deepEqual(down, DOWN);
});

test("a redirect to the cloud metadata address is not followed", async () => {
  const requested: string[] = [];
  // Behaves like real fetch: follows redirects itself unless asked not to.
  const fake = async (url: string, init?: RequestInit): Promise<Response> => {
    requested.push(url);
    if (url.startsWith("https://example.com/")) {
      const res = redirect("http://169.254.169.254/latest/meta-data/");
      return init?.redirect === "manual" ? res : fake(res.headers.get("location")!, init);
    }
    return new Response("secret");
  };
  assert.deepEqual(await fetchSiteFiles("example.com", fake, NOW, publicDns), DOWN);
  assert.ok(requested.every((u) => u.startsWith("https://example.com/")), requested.join(","));
});

test("a host resolving to a private address is refused before any request", async () => {
  let calls = 0;
  const fake = async () => {
    calls++;
    return new Response("User-agent: *");
  };
  assert.deepEqual(await fetchSiteFiles("intranet.example", fake, NOW, async () => ["10.0.0.5"]), DOWN);
  assert.equal(calls, 0);
});

test("a host that resolves to any private address is refused", async () => {
  const fake = async () => new Response("User-agent: *");
  assert.deepEqual(await fetchSiteFiles("mixed.example", fake, NOW, async () => ["93.184.215.14", "::ffff:10.0.0.5"]), DOWN);
});

test("localhost is refused", async () => {
  const resolved: string[] = [];
  const fake = async () => new Response("User-agent: *");
  const result = await fetchSiteFiles("localhost", fake, NOW, async (host) => {
    resolved.push(host);
    return ["127.0.0.1"];
  });
  assert.deepEqual(result, DOWN);
  assert.ok(resolved.includes("localhost"));
});

test("up to three redirects are followed, a fourth is not", async () => {
  const chain = (hops: number) => {
    const requested: string[] = [];
    const fake = async (url: string) => {
      requested.push(url);
      const n = Number(new URL(url).searchParams.get("n") ?? 0);
      if (n < hops) return redirect(`/next?n=${n + 1}`);
      return new Response("User-agent: *");
    };
    return { fake, requested };
  };

  const three = chain(3);
  assert.equal((await fetchSiteFiles("example.com", three.fake, NOW, publicDns)).robotsTxt, "User-agent: *");

  const four = chain(4);
  assert.deepEqual(await fetchSiteFiles("example.com", four.fake, NOW, publicDns), DOWN);
  assert.ok(!four.requested.some((u) => u.endsWith("n=4")), four.requested.join(","));
});

test("a redirect without a Location or to a non-http scheme is a failure", async () => {
  const noLocation = async () => new Response(null, { status: 302 });
  assert.deepEqual(await fetchSiteFiles("example.com", noLocation, NOW, publicDns), DOWN);
  const fileScheme = async () => redirect("file:///etc/passwd");
  assert.deepEqual(await fetchSiteFiles("example.com", fileScheme, NOW, publicDns), DOWN);
});

test("large bodies are read only up to 500 KB and the stream is cancelled", async () => {
  const cancelled: string[] = [];
  const bigStream = (name: string) => {
    let sent = 0;
    const chunk = new TextEncoder().encode("a".repeat(64 * 1024));
    return new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= 2_000_000) return controller.close();
        sent += chunk.length;
        controller.enqueue(chunk);
      },
      cancel() {
        cancelled.push(name);
      },
    });
  };
  const fake = async (url: string) => new Response(bigStream(new URL(url).pathname));
  const result = await fetchSiteFiles("example.com", fake, NOW, publicDns);
  assert.ok(result.robotsTxt !== null);
  assert.equal(Buffer.byteLength(result.robotsTxt), 500_000);
  assert.ok(cancelled.includes("/robots.txt"), cancelled.join(","));
});

test("a declared body over 5 MB is treated as a failure", async () => {
  const fake = async () => new Response("User-agent: *", { headers: { "content-length": "6000000" } });
  assert.deepEqual(await fetchSiteFiles("example.com", fake, NOW, publicDns), DOWN);
});
