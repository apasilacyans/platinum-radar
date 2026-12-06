// src/app/s/[token]/scope.ts
import { notFound } from "next/navigation";
import { cache } from "react";
import { db } from "@/db";
import { resolveShareToken } from "@/lib/share/links";

// Layout and page both need the scope. cache() makes the lookup run once per request.
// Unknown, revoked and expired tokens all resolve to null, so all of them are a plain 404.
// The token is never logged.
export const shareScope = cache(async (token: string): Promise<{ teamId: string; siteId: string }> => {
  const scope = await resolveShareToken(db(), token, new Date());
  if (!scope) notFound();
  return scope;
});

// Repeated keys keep the first value, like URLSearchParams.get would for the first occurrence.
export function toSearchParams(raw: Record<string, string | string[] | undefined>): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (first !== undefined) params.set(key, first);
  }
  return params;
}
