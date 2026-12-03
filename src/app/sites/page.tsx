// src/app/sites/page.tsx
import Link from "next/link";
import { db } from "@/db";
import { requireUser } from "@/lib/auth/current";
import { daysAgo, eventCountsSince } from "@/lib/sites/queries";
import { listSites } from "@/lib/sites/repo";

export default async function SitesPage() {
  const user = await requireUser();
  const [sites, counts] = await Promise.all([listSites(db(), user.teamId), eventCountsSince(db(), user.teamId, daysAgo(1))]);
  return (
    <main>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Sites</h1>
        <Link href="/sites/new" className="rounded bg-slate-900 px-4 py-2 text-sm text-white">
          Add site
        </Link>
      </div>
      {sites.length === 0 ? (
        <p className="text-slate-600">No sites yet. Add one to get your install snippet.</p>
      ) : (
        <ul className="divide-y rounded-xl bg-white shadow">
          {sites.map((s) => (
            <li key={s.id}>
              <Link href={`/sites/${s.id}`} className="flex justify-between px-5 py-4 hover:bg-slate-50">
                <span className="font-medium">{s.domain}</span>
                <span className="text-sm text-slate-600">{counts.get(s.id) ?? 0} agent events in the last 24 hours</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
