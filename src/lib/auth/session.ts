// src/lib/auth/session.ts
import { createHmac, timingSafeEqual } from "node:crypto";
import { SESSION_DAYS } from "./constants";

const mac = (payload: string, secret: string) => createHmac("sha256", secret).update(payload).digest("base64url");

export function signSession(userId: string, now: Date, secret: string): string {
  const payload = Buffer.from(JSON.stringify({ uid: userId, exp: now.getTime() + SESSION_DAYS * 86_400_000 })).toString("base64url");
  return `${payload}.${mac(payload, secret)}`;
}

export function readSession(token: string | undefined, now: Date, secret: string): { userId: string } | null {
  if (!token) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const given = Buffer.from(sig);
  const expected = Buffer.from(mac(payload, secret));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const { uid, exp } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (typeof uid !== "string" || typeof exp !== "number" || exp < now.getTime()) return null;
    return { userId: uid };
  } catch {
    return null;
  }
}
