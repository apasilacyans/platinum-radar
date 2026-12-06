// src/lib/auth/users.ts
import { count, eq, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { teams, users } from "@/db/schema";

export type CurrentUser = { id: string; email: string; teamId: string };

export class OwnerExistsError extends Error {
  constructor() {
    super("This install already has an owner");
  }
}

export async function countUsers(db: Db): Promise<number> {
  const [row] = await db.select({ n: count() }).from(users);
  return row.n;
}

// The table lock makes two simultaneous setup submissions create one owner.
export async function createOwner(db: Db, input: { email: string; passwordHash: string }): Promise<{ userId: string; teamId: string }> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`LOCK TABLE users IN EXCLUSIVE MODE`);
    const [existing] = await tx.select({ n: count() }).from(users);
    if (existing.n > 0) throw new OwnerExistsError();
    const [team] = await tx.insert(teams).values({ name: "My team" }).returning();
    const [user] = await tx.insert(users).values({ teamId: team.id, email: input.email, passwordHash: input.passwordHash }).returning();
    return { userId: user.id, teamId: team.id };
  });
}

// Checks for an owner before hashing, so a claimed install's /setup costs no argon2 work.
// createOwner still re-checks under its lock for submissions that race the first one.
export async function claimOwner(
  db: Db,
  input: { email: string; password: string },
  hash: (password: string) => Promise<string>,
): Promise<{ userId: string; teamId: string }> {
  if ((await countUsers(db)) > 0) throw new OwnerExistsError();
  return createOwner(db, { email: input.email, passwordHash: await hash(input.password) });
}

export async function findUserByEmail(db: Db, email: string) {
  const [row] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  return row ?? null;
}

export async function findUserById(db: Db, id: string): Promise<CurrentUser | null> {
  const [row] = await db.select({ id: users.id, email: users.email, teamId: users.teamId }).from(users).where(eq(users.id, id)).limit(1);
  return row ?? null;
}
