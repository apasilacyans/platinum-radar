// src/lib/sites/repo.ts
import { and, asc, eq } from "drizzle-orm";
import type { Db } from "@/db";
import { sites } from "@/db/schema";
import { normalizeDomain } from "./domain";
import { generateKeys, hashKey } from "./keys";

export type SiteRow = typeof sites.$inferSelect;

export class SiteExistsError extends Error {
  constructor(domain: string) {
    super(`Site ${domain} already exists`);
  }
}

export type NewSite = {
  teamId: string;
  domain: string;
  robotsTxt: string | null;
  robotsFetchedAt: Date | null;
  llmsPaths: string[];
};

function isUniqueViolation(err: unknown, constraint: string): boolean {
  const e = ((err as { cause?: unknown })?.cause ?? err) as { code?: string; constraint?: string } | null;
  return e?.code === "23505" && e?.constraint === constraint;
}

export async function createSite(db: Db, input: NewSite): Promise<{ site: SiteRow; publicKey: string; secretKey: string }> {
  const domain = normalizeDomain(input.domain);
  if (!domain) throw new Error(`Invalid domain: ${input.domain}`);
  const { publicKey, secretKey } = generateKeys();
  try {
    const [site] = await db
      .insert(sites)
      .values({ ...input, domain, publicKey, secretKeyHash: hashKey(secretKey) })
      .returning();
    return { site, publicKey, secretKey };
  } catch (err) {
    if (isUniqueViolation(err, "sites_team_domain")) throw new SiteExistsError(domain);
    throw err;
  }
}

export async function findSiteByPublicKey(db: Db, key: string): Promise<SiteRow | null> {
  const [row] = await db.select().from(sites).where(eq(sites.publicKey, key)).limit(1);
  return row ?? null;
}

export async function findSiteBySecretKey(db: Db, key: string): Promise<SiteRow | null> {
  const [row] = await db.select().from(sites).where(eq(sites.secretKeyHash, hashKey(key))).limit(1);
  return row ?? null;
}

export async function findSiteByDomain(db: Db, teamId: string, domain: string): Promise<SiteRow | null> {
  const [row] = await db
    .select()
    .from(sites)
    .where(and(eq(sites.teamId, teamId), eq(sites.domain, domain)))
    .limit(1);
  return row ?? null;
}

export async function getSite(db: Db, teamId: string, siteId: string): Promise<SiteRow | null> {
  const [row] = await db
    .select()
    .from(sites)
    .where(and(eq(sites.teamId, teamId), eq(sites.id, siteId)))
    .limit(1);
  return row ?? null;
}

export async function listSites(db: Db, teamId: string): Promise<SiteRow[]> {
  return db.select().from(sites).where(eq(sites.teamId, teamId)).orderBy(asc(sites.domain));
}
