// src/app/api/sites/[id]/share-links/[linkId]/route.ts
import { connection } from "next/server";
import { db } from "@/db";
import { getCurrentUser } from "@/lib/auth/current";
import { revokeShareLink } from "@/lib/share/links";
import { getSite } from "@/lib/sites/repo";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// POST on the link id revokes it. getCurrentUser (not requireUser) so a fetch gets 401, not a redirect.
export async function POST(_request: Request, { params }: { params: Promise<{ id: string; linkId: string }> }) {
  await connection();
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id, linkId } = await params;
  if (!UUID.test(id) || !UUID.test(linkId)) return Response.json({ error: "not found" }, { status: 404 });
  const site = await getSite(db(), user.teamId, id);
  if (!site) return Response.json({ error: "not found" }, { status: 404 });
  const revoked = await revokeShareLink(db(), user.teamId, site.id, linkId, new Date());
  if (!revoked) return Response.json({ error: "not found" }, { status: 404 });
  return Response.json({ ok: true });
}
