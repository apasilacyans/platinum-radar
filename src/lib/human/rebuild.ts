// src/lib/human/rebuild.ts
import { and, eq, gte, lt, sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import type { Db } from "@/db";
import {
  humanDaily,
  humanDailyCountries,
  humanDailyDevices,
  humanDailyPages,
  humanDailySources,
  humanPageviews,
} from "@/db/human";
import { HUMAN_RAW_DAYS, partitionUpperBound } from "@/db/partitions";
import { rollupHits, type HumanHit } from "./rollup";

export const HUMAN_ROLLUP_LOCK = 7_274_002;

const HUMAN_PARTITION_NAME = /^human_pageviews_y\d{4}m\d{2}$/;
const MS_PER_DAY = 86_400_000;

function utcDayString(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function utcDayStart(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

export async function rebuildHumanDay(db: Db, pool: Pool, day: string): Promise<"rebuilt" | "busy"> {
  const start = utcDayStart(day);
  const end = new Date(start.getTime() + MS_PER_DAY);
  const client = await pool.connect();
  let held = false;
  try {
    const locked = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_lock($1) AS locked", [
      HUMAN_ROLLUP_LOCK,
    ]);
    if (!locked.rows[0].locked) return "busy";
    held = true;

    const sites = await client.query<{ site_id: string }>(
      `SELECT DISTINCT site_id FROM human_pageviews WHERE ts >= $1 AND ts < $2
       UNION
       SELECT site_id FROM human_daily WHERE day = $3`,
      [start, end, day],
    );

    const tx = drizzle(client);
    let committed = 0;
    for (const { site_id: siteId } of sites.rows) {
      try {
        await client.query("BEGIN");
        await replaceSiteDay(tx, siteId, day, start, end);
        await client.query("COMMIT");
        committed += 1;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        console.error("human rollup failed for site", siteId, err);
      }
    }
    if (sites.rows.length > 0 && committed === 0) {
      throw new Error("human rollup failed for every site");
    }
    return "rebuilt";
  } finally {
    let destroy: unknown;
    if (held) {
      try {
        await client.query("SELECT pg_advisory_unlock($1)", [HUMAN_ROLLUP_LOCK]);
      } catch (err) {
        destroy = err;
      }
    }
    if (destroy !== undefined) client.release(destroy instanceof Error ? destroy : true);
    else client.release();
  }
}

async function replaceSiteDay(
  tx: NodePgDatabase<Record<string, never>>,
  siteId: string,
  day: string,
  start: Date,
  end: Date,
): Promise<void> {
  const raw = await tx
    .select()
    .from(humanPageviews)
    .where(and(eq(humanPageviews.siteId, siteId), gte(humanPageviews.ts, start), lt(humanPageviews.ts, end)));
  if (raw.length === 0) return;

  await tx.delete(humanDaily).where(and(eq(humanDaily.siteId, siteId), eq(humanDaily.day, day)));
  await tx.delete(humanDailyPages).where(and(eq(humanDailyPages.siteId, siteId), eq(humanDailyPages.day, day)));
  await tx.delete(humanDailySources).where(and(eq(humanDailySources.siteId, siteId), eq(humanDailySources.day, day)));
  await tx.delete(humanDailyCountries).where(and(eq(humanDailyCountries.siteId, siteId), eq(humanDailyCountries.day, day)));
  await tx.delete(humanDailyDevices).where(and(eq(humanDailyDevices.siteId, siteId), eq(humanDailyDevices.day, day)));

  const hits: HumanHit[] = raw.map((row) => ({
    ts: row.ts,
    visitorHash: row.visitorHash,
    path: row.path,
    referrerHost: row.referrerHost,
    utmSource: row.utmSource,
    country: row.country,
    device: row.device,
    browser: row.browser,
    os: row.os,
    engagedSeconds: row.engagedSeconds,
  }));
  const rollup = rollupHits(hits);
  const teamId = raw[0].teamId;

  await tx.insert(humanDaily).values({
    teamId,
    siteId,
    day,
    pageviews: rollup.daily.pageviews,
    uniques: rollup.daily.uniques,
    visits: rollup.daily.visits,
    bounces: rollup.daily.bounces,
    engagedSeconds: rollup.daily.engagedSeconds,
  });
  await tx.insert(humanDailyPages).values(
    rollup.pages.map((row) => ({
      teamId,
      siteId,
      day,
      path: row.path,
      isOther: row.isOther,
      pageviews: row.pageviews,
    })),
  );
  await tx.insert(humanDailySources).values(
    rollup.sources.map((row) => ({
      teamId,
      siteId,
      day,
      referrerHost: row.referrerHost,
      utmSource: row.utmSource,
      isOther: row.isOther,
      pageviews: row.pageviews,
    })),
  );
  await tx.insert(humanDailyCountries).values(
    rollup.countries.map((row) => ({
      teamId,
      siteId,
      day,
      country: row.country,
      pageviews: row.pageviews,
    })),
  );
  await tx.insert(humanDailyDevices).values(
    rollup.devices.map((row) => ({
      teamId,
      siteId,
      day,
      device: row.device,
      browser: row.browser,
      os: row.os,
      pageviews: row.pageviews,
    })),
  );
}

export async function dropExpiredHumanPartitions(db: Db, now: Date): Promise<string[]> {
  const cutoff = new Date(now.getTime() - HUMAN_RAW_DAYS * MS_PER_DAY);
  const children = await db.execute<{ name: string }>(sql`
    SELECT child.relname AS name
    FROM pg_inherits
    JOIN pg_class child ON child.oid = pg_inherits.inhrelid
    JOIN pg_class parent ON parent.oid = pg_inherits.inhparent
    WHERE parent.relname = 'human_pageviews'
  `);
  const dropped: string[] = [];
  for (const { name } of children.rows) {
    const bound = partitionUpperBound(name);
    if (bound === null || bound.getTime() > cutoff.getTime()) continue;
    if (!HUMAN_PARTITION_NAME.test(name)) continue;
    await db.execute(sql.raw(`DROP TABLE IF EXISTS ${name}`));
    dropped.push(name);
  }
  return dropped;
}

export async function finalizeHumanYesterday(db: Db, pool: Pool, now: Date): Promise<void> {
  const yesterday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1));
  const day = utcDayString(yesterday);
  let result = await rebuildHumanDay(db, pool, day);
  for (let retry = 0; retry < 3 && result === "busy"; retry++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    result = await rebuildHumanDay(db, pool, day);
  }
  if (result !== "rebuilt") {
    console.error("human yesterday rollup skipped: lock busy");
    return;
  }
  await dropExpiredHumanPartitions(db, now);
}

export async function catchUpHumanRollups(db: Db, pool: Pool, now: Date): Promise<void> {
  const today = utcDayString(now);
  await rebuildHumanDay(db, pool, today);
  const start = utcDayStart(today);
  const missing = await db.execute<{ day: string }>(sql`
    SELECT DISTINCT (pv.ts AT TIME ZONE 'UTC')::date::text AS day
    FROM human_pageviews pv
    WHERE pv.ts < ${start}
      AND NOT EXISTS (
        SELECT 1 FROM human_daily d
        WHERE d.site_id = pv.site_id
          AND d.day = (pv.ts AT TIME ZONE 'UTC')::date
      )
    ORDER BY 1
  `);
  for (const { day } of missing.rows) {
    await rebuildHumanDay(db, pool, day);
  }
}
