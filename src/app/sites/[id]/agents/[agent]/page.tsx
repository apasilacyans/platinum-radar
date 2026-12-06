// src/app/sites/[id]/agents/[agent]/page.tsx
import Link from "next/link";
import { notFound } from "next/navigation";
import { Nav } from "@/components/dashboard/Nav";
import { RangeLinks } from "@/components/dashboard/RangeLinks";
import { db } from "@/db";
import { requireUser } from "@/lib/auth/current";
import { loadAgentHistory } from "@/lib/dashboard/agents";
import { dashboardHref, parseDashboardQuery } from "@/lib/dashboard/range";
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
    <main className="space-y-6">
      <h1 className="text-2xl font-semibold">{site.domain}</h1>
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
