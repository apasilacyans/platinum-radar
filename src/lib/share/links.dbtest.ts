// src/lib/share/links.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { hashKey } from "@/lib/sites/keys";
import { freshTestDb, seedSite } from "@/test/db";
import { createShareLink, listShareLinks, resolveShareToken, revokeShareLink } from "./links";

let db: Db;
let pool: Pool;
before(async () => ({ db, pool } = await freshTestDb()));
after(() => pool.end());

const APP = "https://radar.example";

test("a link stores only the token hash and resolves to its site", async () => {
  const { team, site } = await seedSite(db, "share-a.example");
  const link = await createShareLink(db, team.id, site.id, APP);
  assert.equal(link.token.length, 32);
  assert.equal(link.url, `${APP}/s/${link.token}`);
  const { rows } = await pool.query("SELECT token_hash FROM share_links WHERE id = $1", [link.id]);
  assert.equal(rows[0].token_hash, hashKey(link.token));
  assert.notEqual(rows[0].token_hash, link.token);
  assert.deepEqual(await resolveShareToken(db, link.token, new Date()), { teamId: team.id, siteId: site.id });
  assert.equal(await resolveShareToken(db, "not-a-real-token", new Date()), null);
});

test("revoking stops the link resolving", async () => {
  const { team, site } = await seedSite(db, "share-b.example");
  const link = await createShareLink(db, team.id, site.id, APP);
  assert.equal(await revokeShareLink(db, team.id, site.id, link.id, new Date()), true);
  assert.equal(await resolveShareToken(db, link.token, new Date()), null);
  const listed = await listShareLinks(db, team.id, site.id);
  assert.equal(listed.length, 1);
  assert.ok(listed[0].revokedAt);
  assert.equal("token" in listed[0], false);
});

test("an expired link does not resolve", async () => {
  const { team, site } = await seedSite(db, "share-c.example");
  const link = await createShareLink(db, team.id, site.id, APP);
  await pool.query("UPDATE share_links SET expires_at = $1 WHERE id = $2", [new Date(Date.now() - 60_000), link.id]);
  assert.equal(await resolveShareToken(db, link.token, new Date()), null);
});

test("a token resolves only to its own site, and only its own team can revoke", async () => {
  const a = await seedSite(db, "share-d.example");
  const b = await seedSite(db, "share-e.example");
  const link = await createShareLink(db, a.team.id, a.site.id, APP);
  const resolved = await resolveShareToken(db, link.token, new Date());
  assert.equal(resolved?.siteId, a.site.id);
  assert.notEqual(resolved?.siteId, b.site.id);
  assert.equal(await revokeShareLink(db, b.team.id, b.site.id, link.id, new Date()), false);
  assert.equal(await revokeShareLink(db, a.team.id, b.site.id, link.id, new Date()), false);
  assert.ok(await resolveShareToken(db, link.token, new Date()));
});
