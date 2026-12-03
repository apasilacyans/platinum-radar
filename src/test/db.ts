// src/test/db.ts
import type { Pool } from "pg";
import { createDb, type Db } from "@/db";
import { runMigrations } from "@/db/migrate";
import { ensurePartitions } from "@/db/partitions";

export async function freshTestDb(): Promise<{ db: Db; pool: Pool }> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL is not set (see .env.test)");
  const { db, pool } = createDb(url);
  await pool.query("DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await runMigrations(pool);
  await ensurePartitions(db, new Date());
  return { db, pool };
}
