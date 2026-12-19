// src/app/sites/[id]/agents/[agent]/page.tsx
import { notFound } from "next/navigation";
import { AgentHistoryView } from "@/components/dashboard/AgentHistoryView";
import { RangeLinks } from "@/components/dashboard/RangeLinks";
import { db } from "@/db";
import { requireUser } from "@/lib/auth/current";
import { loadAgentHistory } from "@/lib/dashboard/agents";
import { parseDashboardQuery } from "@/lib/dashboard/range";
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

export default async function AgentHistoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; agent: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const { id, agent: rawAgent } = await params;
  if (!UUID.test(id)) notFound();
  const site = await getSite(db(), user.teamId, id);
  if (!site) notFound();

  // A malformed percent sequence in the segment cannot name a real agent.
  let agent: string;
  try {
    agent = decodeURIComponent(rawAgent);
  } catch {
    notFound();
  }

  const now = new Date();
  const query = parseDashboardQuery(toSearchParams(await searchParams), now);
  const base = `/sites/${site.id}`;
  const history = await loadAgentHistory(
    db(),
    { teamId: user.teamId, siteId: site.id },
    agent,
    query,
    now,
    env().RETENTION_DAYS,
  );

  return (
    <main>
      <AgentHistoryView
        agent={agent}
        history={history}
        base={base}
        query={query}
        range={<RangeLinks pathname={`${base}/agents/${encodeURIComponent(agent)}`} query={query} now={now} />}
      />
    </main>
  );
}
