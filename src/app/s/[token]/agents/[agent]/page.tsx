// src/app/s/[token]/agents/[agent]/page.tsx
import Link from "next/link";
import { notFound } from "next/navigation";
import { Nav } from "@/components/dashboard/Nav";
import { RangeLinks } from "@/components/dashboard/RangeLinks";
import { db } from "@/db";
import { loadAgentHistory } from "@/lib/dashboard/agents";
import { dashboardHref, parseDashboardQuery } from "@/lib/dashboard/range";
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
    <main className="space-y-6">
      <Nav base={base} query={query} active="Agents" />
      <RangeLinks pathname={`${base}/agents/${encodeURIComponent(agent)}`} query={query} now={now} />
      <section className="space-y-3">
        <h2 className="text-lg font-medium">{agent}</h2>
        {history.kind === "visits" ? (
          history.visits.length === 0 ? (
            <p className="text-sm text-slate-600">No visits in this range.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {history.visits.map((v) => (
                <li key={v.visitId} className="flex gap-4">
                  <Link href={dashboardHref(`${base}/visits`, { ...query, visit: v.visitId })} className="underline">
                    {v.visitId}
                  </Link>
                  <span className="text-slate-600">{v.startedAt.toISOString()}</span>
                </li>
              ))}
            </ul>
          )
        ) : (
          <>
            <p className="text-sm text-slate-600">Older than retention.</p>
            {history.days.length === 0 ? (
              <p className="text-sm text-slate-600">No visits in this range.</p>
            ) : (
              <table className="text-left text-sm">
                <thead>
                  <tr className="border-b">
                    <th className="py-2 pr-4 font-medium">Day</th>
                    <th className="py-2 pr-4 font-medium">Visits</th>
                    <th className="py-2 font-medium">Pageviews</th>
                  </tr>
                </thead>
                <tbody>
                  {history.days.map((d) => (
                    <tr key={d.day} className="border-b">
                      <td className="py-2 pr-4">{d.day}</td>
                      <td className="py-2 pr-4">{d.visits}</td>
                      <td className="py-2">{d.pageviews}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </section>
    </main>
  );
}
