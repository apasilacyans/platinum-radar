// src/components/dashboard/VisitsView.tsx
import Link from "next/link";
import { dashboardHref, type DashboardQuery } from "@/lib/dashboard/range";
import type { VisitReport } from "@/lib/dashboard/visits";

// Renders the VisitReport only: the visit list (links set `visit`) and the open visit's steps.
// `pathname` is the visits page path so every link keeps the current range and filters.
export function VisitsView({
  report,
  pathname,
  query,
}: {
  report: VisitReport;
  pathname: string;
  query: DashboardQuery;
}) {
  if (report.kind === "older") return <p className="text-sm text-slate-600">Older than retention.</p>;

  const { visitIds, steps } = report;
  if (visitIds.length === 0) return <p className="text-sm text-slate-600">No visits in this range.</p>;

  return (
    <div className="grid gap-8 md:grid-cols-[16rem_1fr]">
      <ul className="space-y-1 text-sm">
        {visitIds.map((id) => (
          <li key={id} className="break-all">
            <Link
              href={dashboardHref(pathname, { ...query, visit: id })}
              aria-current={id === query.visit ? "true" : undefined}
              className={id === query.visit ? "font-medium" : "text-slate-600 hover:text-slate-900"}
            >
              {id}
            </Link>
          </li>
        ))}
      </ul>
      <ol className="space-y-1 text-sm">
        {steps.map((s, i) => (
          <li key={i} className="flex gap-4">
            <span className="w-12 shrink-0 text-right text-slate-600">{Math.floor(s.elapsedMs / 1000)}s</span>
            <span className="w-20 shrink-0 font-medium">{s.type}</span>
            <span className="break-all">{s.label}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
