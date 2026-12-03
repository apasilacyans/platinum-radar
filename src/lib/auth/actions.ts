// src/lib/auth/actions.ts
"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/db";
import { SESSION_COOKIE } from "./constants";
import { startSession } from "./current";
import { hashPassword, verifyPassword } from "./password";
import { createOwner, findUserByEmail, OwnerExistsError } from "./users";

export type AuthState = { error: string | null };

let dummy: Promise<string> | undefined;
const dummyHash = () => (dummy ??= hashPassword("radar-dummy-password-never-matches"));

const credentials = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(10).max(200),
});

export async function setupOwnerAction(_prev: AuthState, form: FormData): Promise<AuthState> {
  const parsed = credentials.safeParse({ email: form.get("email"), password: form.get("password") });
  if (!parsed.success) return { error: "Enter a valid email and a password of at least 10 characters." };
  try {
    const { userId } = await createOwner(db(), { email: parsed.data.email, passwordHash: await hashPassword(parsed.data.password) });
    await startSession(userId);
  } catch (err) {
    if (err instanceof OwnerExistsError) return { error: "This install already has an owner. Log in instead." };
    throw err;
  }
  redirect("/sites");
}

export async function loginAction(_prev: AuthState, form: FormData): Promise<AuthState> {
  const parsed = credentials.safeParse({ email: form.get("email"), password: form.get("password") });
  if (!parsed.success) return { error: "Wrong email or password." };
  const user = await findUserByEmail(db(), parsed.data.email);
  // Unknown emails still pay for an argon2 verify so response time does not reveal which emails exist.
  const ok = await verifyPassword(user?.passwordHash ?? (await dummyHash()), parsed.data.password);
  if (!user || !ok) return { error: "Wrong email or password." };
  await startSession(user.id);
  redirect("/sites");
}

export async function logoutAction(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}
