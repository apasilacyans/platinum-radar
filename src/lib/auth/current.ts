// src/lib/auth/current.ts
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { env } from "@/lib/env";
import { SESSION_COOKIE, SESSION_DAYS } from "./constants";
import { readSession, signSession } from "./session";
import { findUserById, type CurrentUser } from "./users";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getCurrentUser(): Promise<CurrentUser | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = readSession(token, new Date(), env().AUTH_SECRET);
  if (!session || !UUID.test(session.userId)) return null;
  return findUserById(db(), session.userId);
}

export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

export async function startSession(userId: string): Promise<void> {
  const e = env();
  (await cookies()).set(SESSION_COOKIE, signSession(userId, new Date(), e.AUTH_SECRET), {
    httpOnly: true,
    sameSite: "lax",
    secure: e.APP_URL.startsWith("https://"),
    path: "/",
    maxAge: SESSION_DAYS * 86_400,
  });
}
