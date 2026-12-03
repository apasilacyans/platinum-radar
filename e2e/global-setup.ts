// e2e/global-setup.ts
import { writeFileSync } from "node:fs";
import { createDb } from "../src/db";
import { runMigrations } from "../src/db/migrate";
import { ensurePartitions } from "../src/db/partitions";
import { teams } from "../src/db/schema";
import { createSite } from "../src/lib/sites/repo";

export default async function globalSetup() {
  const { db, pool } = createDb(process.env.E2E_DATABASE_URL!);
  await runMigrations(pool);
  await ensurePartitions(db, new Date());
  await pool.query("TRUNCATE teams, salts CASCADE");
  const [team] = await db.insert(teams).values({ name: "E2E" }).returning();
  const { site, publicKey } = await createSite(db, {
    teamId: team.id,
    domain: "localhost",
    robotsTxt: "",
    robotsFetchedAt: new Date(),
    llmsPaths: [],
  });
  writeFileSync("e2e/.state.json", JSON.stringify({ siteId: site.id, publicKey }));
  await pool.end();
}
