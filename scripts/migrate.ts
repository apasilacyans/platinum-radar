// scripts/migrate.ts
import { createDb } from "../src/db";
import { runMigrations } from "../src/db/migrate";
import { ensurePartitions } from "../src/db/partitions";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL is not set");
    process.exit(1);
  }
  const { db, pool } = createDb(url);
  await runMigrations(pool);
  await ensurePartitions(db, new Date());
  await pool.end();
  console.log("migrations applied");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
