// src/test/db.ts
import type { Pool } from "pg";
import { createDb, type Db } from "@/db";
import { runMigrations } from "@/db/migrate";
import { ensureHumanPartitions, ensurePartitions } from "@/db/partitions";
import { teams } from "@/db/schema";
import { createSite } from "@/lib/sites/repo";

export async function freshTestDb(): Promise<{ db: Db; pool: Pool }> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL is not set (see .env.test)");
  const { db, pool } = createDb(url);
  await pool.query("DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await runMigrations(pool);
  await ensurePartitions(db, new Date());
  await ensureHumanPartitions(db, new Date());
  return { db, pool };
}

export async function seedSite(db: Db, domain = "example.com") {
  const [team] = await db.insert(teams).values({ name: "Test team" }).returning();
  const { site, publicKey, secretKey } = await createSite(db, {
    teamId: team.id,
    domain,
    robotsTxt: "User-agent: GPTBot\nDisallow: /private",
    robotsFetchedAt: new Date(),
    llmsPaths: [],
  });
  return { team, site, publicKey, secretKey };
}
