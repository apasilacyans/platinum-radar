// src/components/dashboard/AgentsView.tsx
import Link from "next/link";
import type { AgentRow } from "@/lib/dashboard/agents";
import { dashboardHref, type DashboardQuery } from "@/lib/dashboard/range";

// `base` is `/sites/<id>` for the owner; the agent cell links to that agent's history page.
export function AgentsView({ base, query, agents }: { base: string; query: DashboardQuery; agents: AgentRow[] }) {
  if (agents.length === 0) return <p className="text-sm text-slate-600">No agents in this range.</p>;
  return (
    <table className="w-full text-left text-sm">
      <thead>
        <tr className="border-b">
          <th className="py-2 pr-4 font-medium">Agent</th>
          <th className="py-2 pr-4 font-medium">Visits</th>
          <th className="py-2 pr-4 font-medium">Pages</th>
          <th className="py-2 pr-4 font-medium">First seen</th>
          <th className="py-2 pr-4 font-medium">Last seen</th>
          <th className="py-2 pr-4 font-medium">Verified</th>
          <th className="py-2 pr-4 font-medium">Robots violations</th>
          <th className="py-2 font-medium">llms hits</th>
        </tr>
      </thead>
      <tbody>
        {agents.map((a) => (
          <tr key={a.agent} className="border-b">
            <td className="py-2 pr-4">
              <Link
                href={dashboardHref(`${base}/agents/${encodeURIComponent(a.agent)}`, query)}
                className="underline"
              >
                {a.agent}
              </Link>
            </td>
            <td className="py-2 pr-4">{a.visits}</td>
            <td className="py-2 pr-4">{a.pages}</td>
            <td className="py-2 pr-4">{a.firstSeen}</td>
            <td className="py-2 pr-4">{a.lastSeen}</td>
            <td className="py-2 pr-4">{a.verifiedPercent}%</td>
            <td className="py-2 pr-4">{a.robotsViolations}</td>
            <td className="py-2">{a.llmsHits}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
