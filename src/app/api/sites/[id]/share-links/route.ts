// src/app/api/sites/[id]/share-links/route.ts
import { connection } from "next/server";
import { db } from "@/db";
import { getCurrentUser } from "@/lib/auth/current";
import { env } from "@/lib/env";
import { createShareLink, listShareLinks } from "@/lib/share/links";
import { getSite } from "@/lib/sites/repo";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// getCurrentUser (not requireUser) so a fetch gets 401, not a redirect.
async function authorize(params: Promise<{ id: string }>) {
  await connection();
  const user = await getCurrentUser();
  if (!user) return { error: Response.json({ error: "unauthorized" }, { status: 401 }) };
  const { id } = await params;
  const site = UUID.test(id) ? await getSite(db(), user.teamId, id) : null;
  if (!site) return { error: Response.json({ error: "not found" }, { status: 404 }) };
  return { user, site };
}

// The only response that ever carries the link. It is shown once; only a hash is stored.
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorize(params);
  if (auth.error) return auth.error;
  const { id, url } = await createShareLink(db(), auth.user.teamId, auth.site.id, env().APP_URL);
  return Response.json({ id, url }, { status: 201, headers: { "Cache-Control": "no-store" } });
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorize(params);
  if (auth.error) return auth.error;
  const links = await listShareLinks(db(), auth.user.teamId, auth.site.id);
  return Response.json({ links });
}
