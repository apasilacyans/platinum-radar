// src/components/dashboard/VisitsView.tsx
import Link from "next/link";
import { dashboardHref, type DashboardQuery } from "@/lib/dashboard/range";
import type { VisitReport } from "@/lib/dashboard/visits";
import { shortStamp } from "./day-label";
import { PageIntro } from "./PageIntro";

// Renders the VisitReport only: the visit list (links set `visit`) and the open visit's steps.
// `pathname` is the visits page path so every link keeps the current range and filters.
export function VisitsView({
  report,
  pathname,
  query,
  range,
}: {
  report: VisitReport;
  pathname: string;
  query: DashboardQuery;
  range?: React.ReactNode;
}) {
  return (
    <div className="space-y-6">
      <PageIntro
        title="Visits"
        lede="One row is one agent session. Open it to see the pages it fetched, in order. The list is the sessions inside the dates above."
      />
      {range}
      {report.kind === "older" ? (
        <p className="text-sm text-muted">These dates are older than the kept history, so the sessions are gone.</p>
      ) : report.visits.length === 0 ? (
        <p className="text-sm text-muted">No agent sessions in this range.</p>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-[18rem_1fr]">
          <ul className="overflow-hidden rounded-2xl border border-line bg-white shadow-[var(--shadow-card)]">
            {report.visits.map((visit) => {
              const on = visit.visitId === query.visit || (query.visit === null && visit.visitId === report.visits[0]?.visitId);
              return (
                <li key={visit.visitId} className="border-b border-line last:border-b-0">
                  <Link
                    href={dashboardHref(pathname, { ...query, visit: visit.visitId })}
                    aria-current={on ? "true" : undefined}
                    className={
                      on
                        ? "block bg-[#F1F5F9] px-4 py-3"
                        : "block px-4 py-3 hover:bg-surface"
                    }
                  >
                    <span className="block truncate text-sm font-medium">{visit.agent}</span>
                    <span className="mt-0.5 block text-xs text-muted">{shortStamp(visit.at)}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
          <ol className="space-y-3 rounded-2xl border border-line bg-white p-5 shadow-[var(--shadow-card)]">
            {report.steps.length === 0 ? (
              <li className="text-sm text-muted">This session did not open a page.</li>
            ) : (
              report.steps.map((step, i) => (
                <li key={i} className="flex items-baseline gap-3 text-sm">
                  <span className="w-12 shrink-0 text-right text-xs tabular-nums text-muted">
                    {Math.floor(step.elapsedMs / 1000)}s
                  </span>
                  <span className="shrink-0 rounded-full bg-[#F1F5F9] px-2 py-0.5 text-xs font-medium">{step.type}</span>
                  <span className="min-w-0 break-all">{step.label}</span>
                </li>
              ))
            )}
          </ol>
        </div>
      )}
    </div>
  );
}
