// src/app/s/[token]/pages/page.tsx
import { Nav } from "@/components/dashboard/Nav";
import { PagesView } from "@/components/dashboard/PagesView";
import { RangeLinks } from "@/components/dashboard/RangeLinks";
import { db } from "@/db";
import { loadPages } from "@/lib/dashboard/pages";
import { parseDashboardQuery } from "@/lib/dashboard/range";
import { env } from "@/lib/env";
import { shareScope, toSearchParams } from "../scope";

export default async function SharePagesPage({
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
  const report = await loadPages(db(), scope, query, now, env().RETENTION_DAYS);

  return (
    <main className="space-y-6">
      <Nav base={base} query={query} active="Pages" />
      <RangeLinks pathname={`${base}/pages`} query={query} now={now} />
      <PagesView {...report} />
    </main>
  );
}
