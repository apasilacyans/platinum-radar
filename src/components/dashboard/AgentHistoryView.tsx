// src/components/dashboard/AgentHistoryView.tsx
import Link from "next/link";
import type { AgentHistory } from "@/lib/dashboard/agents";
import { dashboardHref, type DashboardQuery } from "@/lib/dashboard/range";
import { shortDay, shortStamp } from "./day-label";
import { PageIntro } from "./PageIntro";

export function AgentHistoryView({
  agent,
  history,
  base,
  query,
  range,
}: {
  agent: string;
  history: AgentHistory;
  base: string;
  query: DashboardQuery;
  range?: React.ReactNode;
}) {
  return (
    <div className="space-y-6">
      <PageIntro
        title={agent}
        lede="Sessions from this agent. Open one to see the pages it fetched, in order. Older dates show the daily totals instead of each session."
      />
      {range}
      {history.kind === "visits" ? (
        history.visits.length === 0 ? (
          <p className="text-sm text-muted">No sessions in this range.</p>
        ) : (
          <ul className="overflow-hidden rounded-2xl border border-line bg-white shadow-[var(--shadow-card)]">
            {history.visits.map((visit) => (
              <li key={visit.visitId} className="border-b border-line last:border-b-0">
                <Link
                  href={dashboardHref(`${base}/visits`, { ...query, visit: visit.visitId })}
                  className="flex items-baseline justify-between gap-4 px-4 py-3 text-sm hover:bg-surface"
                >
                  <span className="font-medium">{shortStamp(visit.startedAt)}</span>
                  <span className="text-xs text-muted">Open the session</span>
                </Link>
              </li>
            ))}
          </ul>
        )
      ) : (
        <section className="rounded-2xl border border-line bg-white p-6 shadow-[var(--shadow-card)]">
          <p className="text-sm text-muted">These dates are older than the kept history, so each session is gone.</p>
          {history.days.length === 0 ? (
            <p className="mt-4 text-sm text-muted">No visits in this range.</p>
          ) : (
            <table className="mt-4 w-full text-left text-sm">
              <thead>
                <tr className="border-b border-line text-xs text-muted">
                  <th className="py-2 pr-4 font-medium">Day</th>
                  <th className="py-2 pr-4 font-medium">Visits</th>
                  <th className="py-2 font-medium">Page views</th>
                </tr>
              </thead>
              <tbody>
                {history.days.map((day) => (
                  <tr key={day.day} className="border-b border-line last:border-b-0">
                    <td className="py-3 pr-4">{shortDay(day.day)}</td>
                    <td className="py-3 pr-4 tabular-nums">{day.visits}</td>
                    <td className="py-3 tabular-nums">{day.pageviews}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
    </div>
  );
}
