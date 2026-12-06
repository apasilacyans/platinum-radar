// src/lib/ingest/visit.ts
// Visits are linked without storing the IP: the hash mixes in a salt that
// changes every UTC day and is deleted afterwards (Plausible's approach).
import { createHash, randomBytes } from "node:crypto";
import { lt, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { salts } from "@/db/schema";

export function visitId(salt: string, siteId: string, ip: string, userAgent: string): string {
  return createHash("sha256").update(`${salt}|${siteId}|${ip}|${userAgent}`).digest("hex").slice(0, 32);
}

export function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export async function getDailySalt(db: Db, now: Date): Promise<string> {
  const day = utcDay(now);
  // One statement inserts or returns the day's salt, so a process past midnight deleting
  // older days can never remove the row between this process's insert and read.
  const [row] = await db
    .insert(salts)
    .values({ day, salt: randomBytes(32).toString("hex") })
    .onConflictDoUpdate({ target: salts.day, set: { day: sql`excluded.day` } })
    .returning({ salt: salts.salt });
  await db.delete(salts).where(lt(salts.day, day));
  return row.salt;
}

export function createSaltCache(load: (now: Date) => Promise<string>): (now: Date) => Promise<string> {
  let day = "";
  let value: Promise<string> | null = null;
  return (now) => {
    const d = utcDay(now);
    if (d !== day || !value) {
      day = d;
      value = load(now).catch((err) => {
        value = null;
        throw err;
      });
    }
    return value;
  };
}
