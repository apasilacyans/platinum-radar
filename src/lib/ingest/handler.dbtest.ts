// src/lib/ingest/handler.dbtest.ts
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { monthPartitions } from "@/db/partitions";
import type { AsnLookup } from "@/lib/agent-detect/asn";
import { buildRangeIndex } from "@/lib/agent-detect/ranges";
import { findSiteByPublicKey, findSiteBySecretKey } from "@/lib/sites/repo";
import { freshTestDb, seedSite } from "@/test/db";
import { handleCollect, handleCollectOptions, type IngestDeps } from "./handler";
import { createRateLimiter } from "./rate-limit";
import { createSiteCache, toSiteContext } from "./site-cache";

let db: Db;
let pool: Pool;
let site: { id: string; publicKey: string; secretKey: string };

before(async () => {
  ({ db, pool } = await freshTestDb());
  const seeded = await seedSite(db, "example.com");
  site = { id: seeded.site.id, publicKey: seeded.publicKey, secretKey: seeded.secretKey };
});
after(() => pool.end());
beforeEach(() => pool.query("DELETE FROM agent_events; DELETE FROM ai_referrals; DELETE FROM human_pageviews;"));

const asn: AsnLookup = (ip) => (ip.startsWith("81.") ? { asn: 3320, org: "DTAG Internet service provider operations", country: "DE" } : null);

function deps(overrides: Partial<IngestDeps> = {}): IngestDeps {
  return {
    db,
    config: { threshold: 70, aiReferrals: true, humanAnalytics: true },
    sitesByPublicKey: async (k) => {
      const r = await findSiteByPublicKey(db, k);
      return r ? toSiteContext(r) : null;
    },
    sitesBySecretKey: async (k) => {
      const r = await findSiteBySecretKey(db, k);
      return r ? toSiteContext(r) : null;
    },
    ranges: async () => buildRangeIndex([{ agent: "GPTBot", cidr: "20.171.206.0/24" }]),
    asn: () => asn,
    salt: async () => "test-salt",
    limiter: createRateLimiter({ ratePerSec: 100, burst: 100 }),
    ensurePartitions: async () => {},
    now: () => new Date(),
    ...overrides,
  };
}

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://radar.test/api/collect", {
    method: "POST",
    headers: { "content-type": "text/plain", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const snippet = (events = 1, score = 90) => ({
  kind: "snippet",
  key: site.publicKey,
  score,
  agentHint: "Playwright",
  fingerprint: { tz: "UTC" },
  events: Array.from({ length: events }, () => ({ type: "pageview", t: Date.now(), path: "/pricing", data: {} })),
});

const serverHit = { t: Date.now(), method: "GET", path: "/private/a", ip: "20.171.206.5", headers: { "user-agent": "GPTBot/1.2" }, status: 200, bytes: 10, ttfbMs: 5, cf: null };

const count = async () => (await pool.query("SELECT count(*)::int AS n FROM agent_events")).rows[0].n as number;

test("a server batch with the secret key is stored and verified", async () => {
  const res = await handleCollect(post({ kind: "server", source: "worker", hits: [serverHit] }, { authorization: `Bearer ${site.secretKey}` }), deps());
  assert.equal(res.status, 202);
  const { rows } = await pool.query("SELECT agent, verification, robots_allowed, source FROM agent_events");
  assert.deepEqual(rows, [{ agent: "GPTBot", verification: "verified", robots_allowed: false, source: "worker" }]);
});

test("an unknown secret key is 401", async () => {
  const res = await handleCollect(post({ kind: "server", source: "worker", hits: [serverHit] }, { authorization: "Bearer sk_nope" }), deps());
  assert.equal(res.status, 401);
  assert.equal(await count(), 0);
});

test("an unknown public key is 401", async () => {
  const res = await handleCollect(post({ ...snippet(), key: "pk_0000000000000000" }, { origin: "https://example.com" }), deps());
  assert.equal(res.status, 401);
  assert.equal(await count(), 0);
});

test("the snippet is accepted from www and gets a CORS header", async () => {
  const res = await handleCollect(post(snippet(), { origin: "https://www.example.com", "x-forwarded-for": "81.17.42.9, 10.0.0.1", "user-agent": "Mozilla/5.0 HeadlessChrome/131" }), deps());
  assert.equal(res.status, 202);
  assert.equal(res.headers.get("access-control-allow-origin"), "https://www.example.com");
  const { rows } = await pool.query("SELECT category, verification, ip, country FROM agent_events");
  assert.deepEqual(rows, [{ category: "browser_agent", verification: "likely", ip: "81.17.42.0/24", country: "DE" }]);
});

test("the snippet is accepted from a subdomain; garbage X-Forwarded-For falls back to X-Real-IP", async () => {
  const res = await handleCollect(post(snippet(), { origin: "https://blog.example.com", "x-forwarded-for": "unknown", "x-real-ip": "81.17.42.9:443" }), deps());
  assert.equal(res.status, 202);
  const { rows } = await pool.query("SELECT ip FROM agent_events");
  assert.deepEqual(rows, [{ ip: "81.17.42.0/24" }]);
});

test("the snippet from a lookalike or missing origin is 403", async () => {
  for (const origin of ["https://evil-example.com", "https://example.com.evil.io", null]) {
    const res = await handleCollect(post(snippet(), origin ? { origin } : {}), deps());
    assert.equal(res.status, 403, String(origin));
    assert.equal(res.headers.get("access-control-allow-origin"), null);
  }
  assert.equal(await count(), 0);
});

test("51 events, invalid JSON, and bodies over 64 KB are 400", async () => {
  const origin = { origin: "https://example.com" };
  assert.equal((await handleCollect(post(snippet(51), origin), deps())).status, 400);
  assert.equal((await handleCollect(post("{nope", origin), deps())).status, 400);
  const big = snippet(1);
  (big.events[0] as { data: unknown }).data = { pad: "x".repeat(70_000) };
  assert.equal((await handleCollect(post(big, origin), deps())).status, 400);
  assert.equal(await count(), 0);
});

test("a snippet batch below the threshold is accepted but not stored", async () => {
  const res = await handleCollect(post(snippet(1, 40), { origin: "https://example.com" }), deps());
  assert.equal(res.status, 202);
  assert.equal(await count(), 0);
});

test("AI referrals are counted, and dropped when the setting is off", async () => {
  const body = { kind: "ai_referral", key: site.publicKey, source: "chatgpt", path: "/menu?utm_source=chatgpt.com" };
  const origin = { origin: "https://example.com" };
  await handleCollect(post(body, origin), deps());
  await handleCollect(post(body, origin), deps());
  let { rows } = await pool.query("SELECT source, landing_path, count FROM ai_referrals");
  assert.deepEqual(rows, [{ source: "chatgpt", landing_path: "/menu", count: 2 }]);

  await pool.query("DELETE FROM ai_referrals");
  await handleCollect(post(body, origin), deps({ config: { threshold: 70, aiReferrals: false, humanAnalytics: true } }));
  ({ rows } = await pool.query("SELECT * FROM ai_referrals"));
  assert.equal(rows.length, 0);
});

test("over the rate limit is 429", async () => {
  const d = deps({ limiter: createRateLimiter({ ratePerSec: 0.001, burst: 1 }) });
  const origin = { origin: "https://example.com" };
  assert.equal((await handleCollect(post(snippet(), origin), d)).status, 202);
  assert.equal((await handleCollect(post(snippet(), origin), d)).status, 429);
});

test("a public-key flood does not rate-limit the secret-key path", async () => {
  const d = deps({ limiter: createRateLimiter({ ratePerSec: 0.001, burst: 1 }) });
  const origin = { origin: "https://example.com" };
  assert.equal((await handleCollect(post(snippet(), origin), d)).status, 202);
  assert.equal((await handleCollect(post(snippet(), origin), d)).status, 429);
  const server = await handleCollect(post({ kind: "server", source: "worker", hits: [serverHit] }, { authorization: `Bearer ${site.secretKey}` }), d);
  assert.equal(server.status, 202);
});

test("over the per-IP limit is 429 before any key lookup", async () => {
  let lookups = 0;
  const d = deps({
    ipLimiter: createRateLimiter({ ratePerSec: 0.001, burst: 1 }),
    sitesByPublicKey: async () => {
      lookups++;
      return null;
    },
  });
  const from = (ip: string) => ({ origin: "https://example.com", "x-forwarded-for": ip });
  const junk = { ...snippet(), key: "pk_aaaaaaaaaaaaaaaaaaaaaaaa" };
  assert.equal((await handleCollect(post(junk, from("81.17.42.9")), d)).status, 401);
  assert.equal((await handleCollect(post(junk, from("81.17.42.9")), d)).status, 429);
  assert.equal(lookups, 1);
  assert.equal((await handleCollect(post(junk, from("81.17.42.10")), d)).status, 401, "other IPs are unaffected");
});

test("a per-IP flood of pk and junk from one IP does not 429 a valid sk batch from that IP", async () => {
  const secretCache = createSiteCache((k) => findSiteBySecretKey(db, k));
  const d = deps({
    ipLimiter: createRateLimiter({ ratePerSec: 0.001, burst: 2 }),
    sitesBySecretKey: secretCache,
    peekSecretKey: secretCache.peek,
  });
  const x = { "x-forwarded-for": "81.17.42.9" };
  const batch = { kind: "server", source: "worker", hits: [serverHit] };
  assert.equal((await handleCollect(post(batch, { ...x, authorization: `Bearer ${site.secretKey}` }), d)).status, 202);
  const junk = { ...snippet(), key: "pk_aaaaaaaaaaaaaaaaaaaaaaaa" };
  for (let i = 0; i < 5; i++) await handleCollect(post(junk, { ...x, origin: "https://example.com" }), d);
  await handleCollect(post("garbage", x), d);
  assert.equal((await handleCollect(post(junk, { ...x, origin: "https://example.com" }), d)).status, 429, "the IP is exhausted");
  for (let i = 0; i < 3; i++) {
    assert.equal((await handleCollect(post(batch, { ...x, authorization: `Bearer ${site.secretKey}` }), d)).status, 202);
  }
});

test("unknown sk keys spend the per-IP bucket before any lookup", async () => {
  let lookups = 0;
  const d = deps({
    ipLimiter: createRateLimiter({ ratePerSec: 0.001, burst: 2 }),
    sitesBySecretKey: async () => {
      lookups++;
      return null;
    },
  });
  const batch = { kind: "server", source: "worker", hits: [serverHit] };
  const statuses: number[] = [];
  for (let i = 0; i < 10; i++) {
    const res = await handleCollect(post(batch, { "x-forwarded-for": "81.17.42.9", authorization: `Bearer sk_random${i}aaaaaaaaaaaaaaaaaa` }), d);
    statuses.push(res.status);
  }
  assert.deepEqual(statuses, [401, 401, 429, 429, 429, 429, 429, 429, 429, 429]);
  assert.equal(lookups, 2);
});

test("IPv6 clients share a per-IP bucket per /64", async () => {
  const d = deps({ ipLimiter: createRateLimiter({ ratePerSec: 0.001, burst: 1 }) });
  const junk = { ...snippet(), key: "pk_aaaaaaaaaaaaaaaaaaaaaaaa" };
  const from = (ip: string) => ({ origin: "https://example.com", "x-forwarded-for": ip });
  assert.equal((await handleCollect(post(junk, from("2001:db8:1:2::1")), d)).status, 401);
  assert.equal((await handleCollect(post(junk, from("2001:db8:1:2:dead:beef:0:7")), d)).status, 429);
  assert.equal((await handleCollect(post(junk, from("2001:db8:1:3::1")), d)).status, 401, "another /64 is unaffected");
});

test("a public key used as the Bearer token is 401", async () => {
  const res = await handleCollect(post({ kind: "server", source: "worker", hits: [serverHit] }, { authorization: `Bearer ${site.publicKey}` }), deps());
  assert.equal(res.status, 401);
  assert.equal(await count(), 0);
});

test("a secret key in a snippet body is 401", async () => {
  const res = await handleCollect(post({ ...snippet(), key: site.secretKey }, { origin: "https://example.com" }), deps());
  assert.equal(res.status, 401);
  assert.equal(await count(), 0);
});

test("CORS replies do not allow credentials", async () => {
  const res = await handleCollect(post(snippet(), { origin: "https://example.com" }), deps());
  assert.equal(res.headers.get("access-control-allow-origin"), "https://example.com");
  assert.equal(res.headers.get("access-control-allow-credentials"), null);
  const pre = handleCollectOptions(new Request("http://radar.test/api/collect", { method: "OPTIONS", headers: { origin: "https://example.com" } }));
  assert.equal(pre.headers.get("access-control-allow-credentials"), null);
});

test("an AI referral landing path is capped at 512 characters", async () => {
  const long = `/${"p".repeat(1500)}`;
  const res = await handleCollect(post({ kind: "ai_referral", key: site.publicKey, source: "chatgpt", path: long }, { origin: "https://example.com" }), deps());
  assert.equal(res.status, 202);
  const { rows } = await pool.query("SELECT landing_path FROM ai_referrals");
  assert.equal(rows[0].landing_path.length, 512);
});

test("OPTIONS echoes the origin", () => {
  const res = handleCollectOptions(new Request("http://radar.test/api/collect", { method: "OPTIONS", headers: { origin: "https://example.com" } }));
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("access-control-allow-origin"), "https://example.com");
});

const human = {
  kind: "human_pageview" as const,
  get key() {
    return site.publicKey;
  },
  viewId: "a".repeat(32),
  path: "/pricing?q=secret",
  referrerHost: "ChatGPT.com",
  utmSource: "chatgpt",
  utmMedium: null,
  utmCampaign: null,
};

test("a human page view stores a hash and no IP, and a leave updates it", async () => {
  const origin = { origin: "https://example.com", "x-forwarded-for": "81.17.42.9", "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0" };
  const res = await handleCollect(post(human, origin), deps());
  assert.equal(res.status, 202);
  const stored = await pool.query("SELECT path, referrer_host, country, device, visitor_hash FROM human_pageviews");
  assert.equal(stored.rows[0].path, "/pricing");
  assert.equal(stored.rows[0].referrer_host, "chatgpt.com");
  assert.equal(stored.rows[0].country, "DE");
  assert.equal(stored.rows[0].device, "desktop");
  assert.equal(stored.rows[0].visitor_hash.length, 32);
  const dumped = JSON.stringify(stored.rows[0]);
  assert.equal(dumped.includes("81.17.42.9"), false);

  const leave = await handleCollect(
    post({ kind: "human_leave", key: site.publicKey, viewId: human.viewId, engagedSeconds: 9, verdict: "human" }, origin),
    deps(),
  );
  assert.equal(leave.status, 202);
  const engaged = await pool.query("SELECT engaged_seconds FROM human_pageviews");
  assert.equal(engaged.rows[0].engaged_seconds, 9);
});

test("a registry user agent and a vendor IP store no human row", async () => {
  const origin = { origin: "https://example.com" };
  const bot = await handleCollect(post(human, { ...origin, "user-agent": "GPTBot/1.2" }), deps());
  assert.equal(bot.status, 202);
  const vendor = await handleCollect(
    post({ ...human, viewId: "b".repeat(32) }, { ...origin, "x-forwarded-for": "20.171.206.5", "user-agent": "Mozilla/5.0" }),
    deps(),
  );
  assert.equal(vendor.status, 202);
  const n = await pool.query("SELECT count(*)::int AS n FROM human_pageviews");
  assert.equal(n.rows[0].n, 0);
  const agents = await pool.query("SELECT count(*)::int AS n FROM agent_events");
  assert.equal(agents.rows[0].n, 0);
});

test("human analytics off accepts the beacon and writes nothing", async () => {
  const res = await handleCollect(
    post(human, { origin: "https://example.com" }),
    deps({ config: { threshold: 70, aiReferrals: true, humanAnalytics: false } }),
  );
  assert.equal(res.status, 202);
  const n = await pool.query("SELECT count(*)::int AS n FROM human_pageviews");
  assert.equal(n.rows[0].n, 0);
});

test("an unknown leave is 202 and writes nothing", async () => {
  const res = await handleCollect(
    post(
      { kind: "human_leave", key: site.publicKey, viewId: "c".repeat(32), engagedSeconds: 3, verdict: "human" },
      { origin: "https://example.com" },
    ),
    deps(),
  );
  assert.equal(res.status, 202);
  const n = await pool.query("SELECT count(*)::int AS n FROM human_pageviews");
  assert.equal(n.rows[0].n, 0);
});

test("a site with human analytics off accepts the beacon and writes nothing", async () => {
  await pool.query("UPDATE sites SET human_analytics = false WHERE id = $1", [site.id]);
  try {
    const res = await handleCollect(post(human, { origin: "https://example.com" }), deps());
    assert.equal(res.status, 202);
    const n = await pool.query("SELECT count(*)::int AS n FROM human_pageviews");
    assert.equal(n.rows[0].n, 0);
  } finally {
    await pool.query("UPDATE sites SET human_analytics = true WHERE id = $1", [site.id]);
  }
});

test("a human page view lands in the month partition, not the default", async () => {
  const now = new Date(Date.UTC(2031, 5, 15));
  for (const p of monthPartitions(now, 2, "human_pageviews")) await pool.query(`DROP TABLE IF EXISTS ${p.name}`);
  const origin = { origin: "https://example.com", "x-forwarded-for": "81.17.42.9", "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0" };
  const res = await handleCollect(post({ ...human, viewId: "d".repeat(32) }, origin), deps({ now: () => now }));
  assert.equal(res.status, 202);
  const { rows } = await pool.query("SELECT tableoid::regclass::text AS part FROM human_pageviews");
  const month = monthPartitions(now, 0, "human_pageviews")[0].name;
  assert.equal(rows[0].part, month);
  assert.notEqual(rows[0].part, "human_pageviews_default");
});
