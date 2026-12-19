// src/app/s/[token]/agents/[agent]/page.tsx
import { notFound } from "next/navigation";
import { AgentHistoryView } from "@/components/dashboard/AgentHistoryView";
import { RangeLinks } from "@/components/dashboard/RangeLinks";
import { db } from "@/db";
import { loadAgentHistory } from "@/lib/dashboard/agents";
import { parseDashboardQuery } from "@/lib/dashboard/range";
import { env } from "@/lib/env";
import { shareScope, toSearchParams } from "../../scope";

// Markup mirrors the owner page at src/app/sites/[id]/agents/[agent]/page.tsx. The data comes from the
// same loadAgentHistory; only the base path and the scope differ.
export default async function ShareAgentHistoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string; agent: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { token, agent: rawAgent } = await params;
  const scope = await shareScope(token);

  // A malformed percent sequence in the segment cannot name a real agent.
  let agent: string;
  try {
    agent = decodeURIComponent(rawAgent);
  } catch {
    notFound();
  }

  const now = new Date();
  const query = parseDashboardQuery(toSearchParams(await searchParams), now);
  const base = `/s/${token}`;
  const history = await loadAgentHistory(db(), scope, agent, query, now, env().RETENTION_DAYS);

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
