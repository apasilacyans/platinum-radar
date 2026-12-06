// src/app/s/[token]/page.tsx
import { OverviewView } from "@/components/dashboard/OverviewView";
import { db } from "@/db";
import { loadOverview } from "@/lib/dashboard/overview";
import { parseDashboardQuery } from "@/lib/dashboard/range";
import { humanPanel } from "@/lib/human/queries";
import { shareScope, toSearchParams } from "./scope";

export default async function ShareOverviewPage({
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
  const [overview, panel] = await Promise.all([
    loadOverview(db(), scope, query),
    humanPanel(db(), scope.siteId, { from: query.from, to: query.to }),
  ]);

  return (
    <main>
      <OverviewView
        base={`/s/${token}`}
        query={query}
        now={now}
        overview={overview}
        panel={panel}
        showInstall={false}
        showShareLinks={false}
      />
    </main>
  );
}
