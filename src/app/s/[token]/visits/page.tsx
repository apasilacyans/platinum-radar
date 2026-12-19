// src/app/s/[token]/visits/page.tsx
import { RangeLinks } from "@/components/dashboard/RangeLinks";
import { VisitsView } from "@/components/dashboard/VisitsView";
import { db } from "@/db";
import { parseDashboardQuery } from "@/lib/dashboard/range";
import { loadVisits } from "@/lib/dashboard/visits";
import { env } from "@/lib/env";
import { shareScope, toSearchParams } from "../scope";

export default async function ShareVisitsPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { token } = await params;
  const scope = await shareScope(token);

  const now = new Date();
  const query = parseDashboardQuery(toSearchParams(await searchParams), now);
  const base = `/s/${token}`;
  const report = await loadVisits(db(), scope, query, now, env().RETENTION_DAYS);

  return (
    <main>
      <VisitsView
        report={report}
        pathname={`${base}/visits`}
        query={query}
        range={<RangeLinks pathname={`${base}/visits`} query={query} now={now} />}
      />
    </main>
  );
}
