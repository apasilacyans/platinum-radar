// src/lib/startup.ts
import { count } from "drizzle-orm";
import type { Pool } from "pg";
import { db, pool, type Db } from "@/db";
import { runMigrations } from "@/db/migrate";
import { ensurePartitions } from "@/db/partitions";
import { agentIpRanges } from "@/db/schema";
import { refreshIpRanges } from "@/lib/agent-detect/ip-lists";
import { startAsnLoad } from "@/lib/agent-detect/runtime";
import { env } from "@/lib/env";

export type StartupDeps = {
  database: Db;
  pool: Pool;
  dataDir: string;
  loadAsn: (dataDir: string) => Promise<void>;
  refreshRanges: (database: Db) => Promise<{ updated: string[]; failed: string[] }>;
};

// Migration or partition failures reject so the server does not start on a broken schema.
// The ASN dataset and vendor IP lists come from the network; they load in the background
// and their failures are only logged. Daily and weekly refreshes arrive with the scheduler in Plan 4.
export async function startup(deps: Partial<StartupDeps> = {}): Promise<void> {
  const database = deps.database ?? db();
  const loadAsn = deps.loadAsn ?? startAsnLoad;
  const refreshRanges = deps.refreshRanges ?? ((d: Db) => refreshIpRanges(d));
  await runMigrations(deps.pool ?? pool());
  await ensurePartitions(database, new Date());
  void loadAsn(deps.dataDir ?? env().DATA_DIR).catch((err) => console.error("ASN dataset could not be loaded", err));
  const [{ n }] = await database.select({ n: count() }).from(agentIpRanges);
  if (n === 0) {
    void refreshRanges(database)
      .then((r) => console.log(`IP ranges loaded for ${r.updated.length} agents; failed: ${r.failed.join(", ") || "none"}`))
      .catch((err) => console.error("IP range refresh failed", err));
  }
}
