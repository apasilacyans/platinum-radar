// src/app/s/[token]/agents/page.tsx
import { AgentsView } from "@/components/dashboard/AgentsView";
import { Nav } from "@/components/dashboard/Nav";
import { RangeLinks } from "@/components/dashboard/RangeLinks";
import { db } from "@/db";
import { loadAgents } from "@/lib/dashboard/agents";
import { parseDashboardQuery } from "@/lib/dashboard/range";
import { shareScope, toSearchParams } from "../scope";

export default async function ShareAgentsPage({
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
  const agents = await loadAgents(db(), scope, query);

  return (
    <main className="space-y-6">
      <Nav base={base} query={query} active="Agents" />
      <RangeLinks pathname={`${base}/agents`} query={query} now={now} />
      <AgentsView base={base} query={query} agents={agents} />
    </main>
  );
}
