// src/lib/sites/repo.dbtest.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { Db } from "@/db";
import { teams } from "@/db/schema";
import { freshTestDb, seedSite } from "@/test/db";
import { createSite, findSiteByDomain, findSiteByPublicKey, findSiteBySecretKey, getSite, SiteExistsError } from "./repo";

let db: Db;
let pool: Pool;
before(async () => ({ db, pool } = await freshTestDb()));
after(() => pool.end());

test("finds a site by either key; the secret is stored only as a hash", async () => {
  const { site, publicKey, secretKey } = await seedSite(db, "keys.example");
  assert.equal((await findSiteByPublicKey(db, publicKey))?.id, site.id);
  assert.equal((await findSiteBySecretKey(db, secretKey))?.id, site.id);
  assert.equal(await findSiteBySecretKey(db, "sk_wrong"), null);
  const { rows } = await pool.query("SELECT secret_key_hash FROM sites WHERE id = $1", [site.id]);
  assert.notEqual(rows[0].secret_key_hash, secretKey);
});

test("the same domain twice in one team is refused", async () => {
  const { team, site } = await seedSite(db, "dupe.example");
  await assert.rejects(
    createSite(db, { teamId: team.id, domain: "dupe.example", robotsTxt: null, robotsFetchedAt: null, llmsPaths: [] }),
    SiteExistsError,
  );
  assert.equal((await findSiteByDomain(db, team.id, "dupe.example"))?.id, site.id);
});

test("domains are normalised, so www and case variants collide", async () => {
  const { team, site } = await seedSite(db, "WWW.Normal.example");
  assert.equal(site.domain, "normal.example");
  await assert.rejects(
    createSite(db, { teamId: team.id, domain: "normal.example", robotsTxt: null, robotsFetchedAt: null, llmsPaths: [] }),
    SiteExistsError,
  );
});

test("an invalid domain is refused", async () => {
  const { team } = await seedSite(db, "valid.example");
  await assert.rejects(
    createSite(db, { teamId: team.id, domain: "192.168.1.1", robotsTxt: null, robotsFetchedAt: null, llmsPaths: [] }),
    /Invalid domain/,
  );
});

test("getSite does not return another team's site", async () => {
  const { site } = await seedSite(db, "mine.example");
  const [other] = await db.insert(teams).values({ name: "Other" }).returning();
  assert.equal(await getSite(db, other.id, site.id), null);
});
