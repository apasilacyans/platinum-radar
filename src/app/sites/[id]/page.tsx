// src/app/sites/[id]/page.tsx
import { notFound } from "next/navigation";
import { db } from "@/db";
import { requireUser } from "@/lib/auth/current";
import { env } from "@/lib/env";
import { humanPanel, lastDays } from "@/lib/human/queries";
import { daysAgo, recentEvents, referralTotals } from "@/lib/sites/queries";
import { getSite } from "@/lib/sites/repo";
import { snippetTag } from "@/lib/sites/snippet-tag";
import { InstallWait } from "./InstallWait";
import { PeoplePanel } from "./PeoplePanel";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function SitePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const site = await getSite(db(), user.teamId, id);
  if (!site) notFound();

  const since = daysAgo(7).toISOString().slice(0, 10);
  const now = new Date();
  const [events, referrals, panel] = await Promise.all([
    recentEvents(db(), site.id),
    referralTotals(db(), site.id, since),
    humanPanel(db(), site.id, lastDays(now, 7)),
  ]);
  const tag = snippetTag(env().APP_URL, site.publicKey);
  const robots = site.robotsTxt === null ? "could not be read" : site.robotsTxt === "" ? "none (everything allowed)" : "found";

  return (
    <main className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold">{site.domain}</h1>
        <p className="mt-1 text-sm text-slate-600">
          robots.txt: {robots} · llms.txt links: {site.llmsPaths.length}
        </p>
      </div>

      <section className="rounded-xl bg-white p-6 shadow">
        <h2 className="mb-2 font-medium">Install</h2>
        {panel.seen ? (
          <pre className="overflow-x-auto rounded bg-slate-900 p-4 text-sm text-slate-100">{tag}</pre>
        ) : (
          <InstallWait siteId={site.id} tag={tag} since={now.toISOString()} />
        )}
      </section>

      {panel.seen ? <PeoplePanel panel={panel} /> : null}

      <section className="rounded-xl bg-white p-6 shadow">
        <h2 className="mb-2 font-medium">Visitors sent by AI answers (last 7 days)</h2>
        {referrals.length === 0 ? (
          <p className="text-sm text-slate-600">None yet.</p>
        ) : (
          <ul className="text-sm">
            {referrals.map((r) => (
              <li key={r.source}>
                {r.source}: {r.visits}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-xl bg-white p-6 shadow">
        <h2 className="mb-4 font-medium">Latest agent events</h2>
        {events.length === 0 ? (
          <p className="text-sm text-slate-600">No agent events yet</p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="text-slate-500">
              <tr>
                <th className="py-2">Time (UTC)</th>
                <th>Agent</th>
                <th>Type</th>
                <th>Label</th>
                <th>Event</th>
                <th>Path</th>
                <th>Country</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {events.map((e, i) => (
                <tr key={i}>
                  <td className="py-2 whitespace-nowrap">{e.ts.toISOString().slice(0, 19).replace("T", " ")}</td>
                  <td>{e.agent}</td>
                  <td>{e.category.replace(/_/g, " ")}</td>
                  <td>{e.verification}</td>
                  <td>{e.type}</td>
                  <td className="max-w-xs truncate">{e.path}</td>
                  <td>{e.country ?? "?"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}
