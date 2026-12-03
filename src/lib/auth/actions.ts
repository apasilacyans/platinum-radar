// src/lib/auth/actions.ts
"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/db";
import { clientIp } from "@/lib/ingest/client-ip";
import { SESSION_COOKIE } from "./constants";
import { startSession } from "./current";
import { createLoginLimiter } from "./login-limit";
import { hashPassword, verifyPassword } from "./password";
import { claimOwner, findUserByEmail, OwnerExistsError } from "./users";

export type AuthState = { error: string | null };

let dummy: Promise<string> | undefined;
const dummyHash = () => (dummy ??= hashPassword("radar-dummy-password-never-matches"));
const loginLimiter = createLoginLimiter();
const LOGIN_FAILED = "Wrong email or password.";

const credentials = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(10).max(200),
});

export async function setupOwnerAction(_prev: AuthState, form: FormData): Promise<AuthState> {
  const parsed = credentials.safeParse({ email: form.get("email"), password: form.get("password") });
  if (!parsed.success) return { error: "Enter a valid email and a password of at least 10 characters." };
  try {
    const { userId } = await claimOwner(db(), parsed.data, hashPassword);
    await startSession(userId);
  } catch (err) {
    if (err instanceof OwnerExistsError) return { error: "This install already has an owner. Log in instead." };
    throw err;
  }
  redirect("/sites");
}

export async function loginAction(_prev: AuthState, form: FormData): Promise<AuthState> {
  const parsed = credentials.safeParse({ email: form.get("email"), password: form.get("password") });
  if (!parsed.success) return { error: LOGIN_FAILED };
  // Same message when limited, so the limit does not confirm which emails exist.
  if (!loginLimiter.allow(clientIp(await headers()), parsed.data.email)) return { error: LOGIN_FAILED };
  const user = await findUserByEmail(db(), parsed.data.email);
  // Unknown emails still pay for an argon2 verify so response time does not reveal which emails exist.
  const ok = await verifyPassword(user?.passwordHash ?? (await dummyHash()), parsed.data.password);
  if (!user || !ok) {
    loginLimiter.failed(parsed.data.email);
    return { error: LOGIN_FAILED };
  }
  await startSession(user.id);
  redirect("/sites");
}

export async function logoutAction(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}
