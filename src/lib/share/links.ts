// src/lib/share/links.ts
import { randomBytes } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import type { Db } from "@/db";
import { shareLinks } from "@/db/schema";
import { hashKey } from "@/lib/sites/keys";

// Only the sha256 of the token is stored. The token itself exists in the create response and nowhere else.
export async function createShareLink(
  db: Db,
  teamId: string,
  siteId: string,
  appUrl: string,
  expiresAt: Date | null = null,
): Promise<{ id: string; url: string; token: string }> {
  const token = randomBytes(24).toString("base64url");
  const [row] = await db
    .insert(shareLinks)
    .values({ teamId, siteId, tokenHash: hashKey(token), expiresAt })
    .returning({ id: shareLinks.id });
  return { id: row.id, url: `${appUrl.replace(/\/+$/, "")}/s/${token}`, token };
}

// Scoped by team and site so one team can never revoke another team's link. Idempotent revokes return false.
export async function revokeShareLink(db: Db, teamId: string, siteId: string, id: string, now: Date): Promise<boolean> {
  const rows = await db
    .update(shareLinks)
    .set({ revokedAt: now })
    .where(and(eq(shareLinks.id, id), eq(shareLinks.teamId, teamId), eq(shareLinks.siteId, siteId), isNull(shareLinks.revokedAt)))
    .returning({ id: shareLinks.id });
  return rows.length > 0;
}

// A link works while it is not revoked and has no expiry or one still in the future.
export async function resolveShareToken(db: Db, token: string, now: Date): Promise<{ teamId: string; siteId: string } | null> {
  const [row] = await db
    .select()
    .from(shareLinks)
    .where(eq(shareLinks.tokenHash, hashKey(token)))
    .limit(1);
  if (!row || row.revokedAt) return null;
  if (row.expiresAt && row.expiresAt.getTime() <= now.getTime()) return null;
  return { teamId: row.teamId, siteId: row.siteId };
}

export async function listShareLinks(
  db: Db,
  teamId: string,
  siteId: string,
): Promise<{ id: string; createdAt: Date; revokedAt: Date | null }[]> {
  return db
    .select({ id: shareLinks.id, createdAt: shareLinks.createdAt, revokedAt: shareLinks.revokedAt })
    .from(shareLinks)
    .where(and(eq(shareLinks.teamId, teamId), eq(shareLinks.siteId, siteId)))
    .orderBy(desc(shareLinks.createdAt));
}
