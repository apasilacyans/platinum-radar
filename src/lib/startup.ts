// src/lib/startup.ts
import type { Pool } from "pg";
import { db, pool, type Db } from "@/db";
import { runMigrations } from "@/db/migrate";
import { ensureHumanPartitions, ensurePartitions } from "@/db/partitions";
import { agentIpRanges } from "@/db/schema";
import { refreshIpRanges } from "@/lib/agent-detect/ip-lists";
import { AGENTS } from "@/lib/agent-detect/registry";
import { startAsnLoad } from "@/lib/agent-detect/runtime";
import { env } from "@/lib/env";
import { catchUpAgentRollups } from "@/lib/dashboard/rebuild";
import { deleteExpiredAgentEvents } from "@/lib/dashboard/retention";
import { catchUpHumanRollups } from "@/lib/human/rebuild";
import { nextWake, RADAR_JOBS } from "@/lib/jobs/clock";
import { runJobs, type Retain } from "@/lib/jobs/run";

type RefreshResult = { updated: string[]; failed: string[] };

export type StartupDeps = {
  database: Db;
  pool: Pool;
  dataDir: string;
  loadAsn: (dataDir: string) => Promise<void>;
  refreshRanges: (database: Db) => Promise<RefreshResult>;
  schedule: (fn: () => void, ms: number) => void;
  retain: Retain;
};

export const IP_RETRY_MS = 60_000;

const runLater = (fn: () => void, ms: number) => {
  setTimeout(fn, ms).unref();
};

const logHuman = (err: unknown) => console.error("human rollup failed", err);
const logAgent = (err: unknown) => console.error("agent rollup failed", err);

// Migration or partition failures reject so the server does not start on a broken schema.
// The ASN dataset and vendor IP lists come from the network; they load in the background
// and their failures are only logged. Repeating work is one clock: the soonest slot runs
// every job due then, then the clock arms the slot after that.
export async function startup(deps: Partial<StartupDeps> = {}): Promise<void> {
  const database = deps.database ?? db();
  const pg = deps.pool ?? pool();
  const loadAsn = deps.loadAsn ?? startAsnLoad;
  const refreshRanges = deps.refreshRanges ?? ((d: Db) => refreshIpRanges(d));
  const schedule = deps.schedule ?? runLater;
  const retain =
    deps.retain ??
    ((database: Db, pg: Pool, now: Date) => deleteExpiredAgentEvents(database, pg, now, env().RETENTION_DAYS));
  const logRetention = (err: unknown) => console.error("agent retention failed", err);
  await runMigrations(pg);
  await ensurePartitions(database, new Date());
  await ensureHumanPartitions(database, new Date());

  schedule(() => void catchUpHumanRollups(database, pg, new Date()).catch(logHuman), 0);
  schedule(() => void catchUpAgentRollups(database, pg, new Date()).catch(logAgent), 0);

  try {
    await retain(database, pg, new Date());
  } catch (err) {
    logRetention(err);
  }
  const dataDir = deps.dataDir ?? env().DATA_DIR;
  const armClock = () => {
    const wake = nextWake(new Date(), RADAR_JOBS);
    schedule(() => {
      void runJobs(wake.ids, { database, pool: pg, now: new Date(), dataDir, retain }).finally(armClock);
    }, wake.ms);
  };
  armClock();

  void loadAsn(dataDir).catch((err) => console.error("ASN dataset could not be loaded", err));

  const missing = await agentsWithoutRanges(database);
  if (missing.length === 0) return;
  console.log(`IP ranges missing for: ${missing.join(", ")}`);
  const refresh = () => refreshRanges(database);
  void logged(refresh()).then((ok) => {
    // One delayed retry covers a vendor list that was briefly unreachable at boot.
    if (!ok) schedule(() => void logged(refresh()), IP_RETRY_MS);
  });
}

// Agents that publish an IP list but have no stored ranges (first boot, or a list that failed before).
async function agentsWithoutRanges(database: Db): Promise<string[]> {
  const rows = await database.selectDistinct({ agent: agentIpRanges.agent }).from(agentIpRanges);
  const present = new Set(rows.map((r) => r.agent));
  return AGENTS.filter((a) => a.ipListUrls.length > 0 && !present.has(a.name)).map((a) => a.name);
}

// Resolves true when every list loaded; never rejects.
function logged(run: Promise<RefreshResult>): Promise<boolean> {
  return run.then(
    (r) => {
      console.log(`IP ranges loaded for ${r.updated.length} agents; failed: ${r.failed.join(", ") || "none"}`);
      return r.failed.length === 0;
    },
    (err) => {
      console.error("IP range refresh failed", err);
      return false;
    },
  );
}
