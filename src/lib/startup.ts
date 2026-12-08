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
import { catchUpAgentRollups, finalizeAgentYesterday, rebuildAgentDay } from "@/lib/dashboard/rebuild";
import { deleteExpiredAgentEvents } from "@/lib/dashboard/retention";
import { catchUpHumanRollups, finalizeHumanYesterday, rebuildHumanDay } from "@/lib/human/rebuild";
import { msUntilNextHourMinute, msUntilUtc } from "@/lib/human/schedule";

type RefreshResult = { updated: string[]; failed: string[] };

export type StartupDeps = {
  database: Db;
  pool: Pool;
  dataDir: string;
  loadAsn: (dataDir: string) => Promise<void>;
  refreshRanges: (database: Db) => Promise<RefreshResult>;
  schedule: (fn: () => void, ms: number) => void;
  retain: (database: Db, pool: Pool, now: Date) => Promise<void>;
};

export const IP_RETRY_MS = 60_000;

const runLater = (fn: () => void, ms: number) => {
  setTimeout(fn, ms).unref();
};

const logHuman = (err: unknown) => console.error("human rollup failed", err);
const logAgent = (err: unknown) => console.error("agent rollup failed", err);

// Migration or partition failures reject so the server does not start on a broken schema.
// The ASN dataset and vendor IP lists come from the network; they load in the background
// and their failures are only logged. Daily and weekly refreshes arrive with the scheduler in Plan 4.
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

  const hourly = () => rebuildHumanDay(database, pg, new Date().toISOString().slice(0, 10));
  const daily = () => finalizeHumanYesterday(database, pg, new Date());
  schedule(() => void catchUpHumanRollups(database, pg, new Date()).catch(logHuman), 0);
  const armHourly = () =>
    schedule(() => void hourly().catch(logHuman).finally(armHourly), msUntilNextHourMinute(new Date(), 5));
  const armDaily = () =>
    schedule(() => void daily().catch(logHuman).finally(armDaily), msUntilUtc(new Date(), 0, 20));
  armHourly();
  armDaily();

  schedule(() => void catchUpAgentRollups(database, pg, new Date()).catch(logAgent), 0);
  const armAgentHourly = () =>
    schedule(
      () => void rebuildAgentDay(database, pg, new Date().toISOString().slice(0, 10)).catch(logAgent).finally(armAgentHourly),
      msUntilNextHourMinute(new Date(), 5),
    );
  const armAgentDaily = () =>
    schedule(
      () => void finalizeAgentYesterday(database, pg, new Date()).catch(logAgent).finally(armAgentDaily),
      msUntilUtc(new Date(), 0, 15),
    );
  armAgentHourly();
  armAgentDaily();

  try {
    await retain(database, pg, new Date());
  } catch (err) {
    logRetention(err);
  }
  const armRetention = () =>
    schedule(
      () => void retain(database, pg, new Date()).catch(logRetention).finally(armRetention),
      msUntilUtc(new Date(), 1, 0),
    );
  armRetention();

  void loadAsn(deps.dataDir ?? env().DATA_DIR).catch((err) => console.error("ASN dataset could not be loaded", err));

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
