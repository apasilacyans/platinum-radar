// src/app/s/[token]/interests/page.tsx
import { InterestsView } from "@/components/dashboard/InterestsView";
import { RangeLinks } from "@/components/dashboard/RangeLinks";
import { db } from "@/db";
import { loadInterests } from "@/lib/dashboard/interests";
import { parseDashboardQuery } from "@/lib/dashboard/range";
import { env } from "@/lib/env";
import { shareScope, toSearchParams } from "../scope";

export default async function ShareInterestsPage({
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
  const report = await loadInterests(db(), scope, query, now, env().RETENTION_DAYS);

  return (
    <main>
      <InterestsView report={report} range={<RangeLinks pathname={`${base}/interests`} query={query} now={now} />} />
    </main>
  );
}
