// src/app/api/sites/[id]/human-seen/route.ts
import { connection } from "next/server";
import { db } from "@/db";
import { getCurrentUser } from "@/lib/auth/current";
import { hasHumanPageviewSince } from "@/lib/human/seen";
import { getSite } from "@/lib/sites/repo";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Polled by InstallWait. getCurrentUser (not requireUser) so a fetch gets 401, not a redirect.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  if (!UUID.test(id)) return Response.json({ error: "not found" }, { status: 404 });
  const site = await getSite(db(), user.teamId, id);
  if (!site) return Response.json({ error: "not found" }, { status: 404 });

  const raw = new URL(request.url).searchParams.get("since");
  const since = raw ? new Date(raw) : null;
  if (!since || Number.isNaN(since.getTime())) return Response.json({ seen: false });
  return Response.json({ seen: await hasHumanPageviewSince(db(), site.id, since) });
}
