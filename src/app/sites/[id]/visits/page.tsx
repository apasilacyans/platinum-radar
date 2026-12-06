// src/app/sites/[id]/visits/page.tsx
import { notFound } from "next/navigation";
import { Nav } from "@/components/dashboard/Nav";
import { RangeLinks } from "@/components/dashboard/RangeLinks";
import { VisitsView } from "@/components/dashboard/VisitsView";
import { db } from "@/db";
import { requireUser } from "@/lib/auth/current";
import { parseDashboardQuery } from "@/lib/dashboard/range";
import { loadVisits } from "@/lib/dashboard/visits";
import { env } from "@/lib/env";
import { getSite } from "@/lib/sites/repo";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Repeated keys keep the first value, like URLSearchParams.get would for the first occurrence.
function toSearchParams(raw: Record<string, string | string[] | undefined>): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (first !== undefined) params.set(key, first);
  }
  return params;
}

export default async function VisitsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const site = await getSite(db(), user.teamId, id);
  if (!site) notFound();

  const now = new Date();
  const query = parseDashboardQuery(toSearchParams(await searchParams), now);
  const base = `/sites/${site.id}`;
  const report = await loadVisits(
    db(),
    { teamId: user.teamId, siteId: site.id },
    query,
    now,
    env().RETENTION_DAYS,
  );

  return (
    <main className="space-y-6">
      <h1 className="text-2xl font-semibold">{site.domain}</h1>
      <Nav base={base} query={query} active="Visits" />
      <RangeLinks pathname={`${base}/visits`} query={query} now={now} />
      <VisitsView report={report} pathname={`${base}/visits`} query={query} />
    </main>
  );
}
