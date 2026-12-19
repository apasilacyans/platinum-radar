// src/components/dashboard/AgentsView.tsx
import Link from "next/link";
import type { AgentRow } from "@/lib/dashboard/agents";
import { dashboardHref, type DashboardQuery } from "@/lib/dashboard/range";
import { shortDay } from "./day-label";
import { PageIntro } from "./PageIntro";

// `base` is `/sites/<id>` for the owner; the agent cell links to that agent's history page.
export function AgentsView({
  base,
  query,
  agents,
  range,
}: {
  base: string;
  query: DashboardQuery;
  agents: AgentRow[];
  range?: React.ReactNode;
}) {
  return (
    <div className="space-y-6">
      <PageIntro
        title="Agents"
        lede="Every agent that fetched the site in this range. Verified means the fetch came from that agent's own network. Open a name to see its sessions."
      />
      {range}
      {agents.length === 0 ? (
        <p className="text-sm text-muted">No agents in this range.</p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-line bg-white shadow-[var(--shadow-card)]">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-line text-xs text-muted">
                <th className="px-4 py-3 font-medium">Agent</th>
                <th className="px-4 py-3 font-medium">Visits</th>
                <th className="px-4 py-3 font-medium">Pages</th>
                <th className="px-4 py-3 font-medium">First seen</th>
                <th className="px-4 py-3 font-medium">Last seen</th>
                <th className="px-4 py-3 font-medium">Verified</th>
                <th className="px-4 py-3 font-medium">Robots violations</th>
                <th className="px-4 py-3 font-medium">llms hits</th>
              </tr>
            </thead>
            <tbody>
              {agents.map((agent) => (
                <tr key={agent.agent} className="border-b border-line last:border-b-0">
                  <td className="px-4 py-3 font-medium">
                    <Link
                      href={dashboardHref(`${base}/agents/${encodeURIComponent(agent.agent)}`, query)}
                      className="hover:underline"
                    >
                      {agent.agent}
                    </Link>
                  </td>
                  <td className="px-4 py-3 tabular-nums">{agent.visits}</td>
                  <td className="px-4 py-3 tabular-nums">{agent.pages}</td>
                  <td className="px-4 py-3 text-muted">{shortDay(agent.firstSeen)}</td>
                  <td className="px-4 py-3 text-muted">{shortDay(agent.lastSeen)}</td>
                  <td className="px-4 py-3 tabular-nums">{agent.verifiedPercent}%</td>
                  <td className="px-4 py-3 tabular-nums">{agent.robotsViolations}</td>
                  <td className="px-4 py-3 tabular-nums">{agent.llmsHits}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
