// src/components/dashboard/VisitsView.tsx
import Link from "next/link";
import { PanelCard } from "@/app/sites/[id]/PeoplePanel";
import { dashboardHref, type DashboardQuery } from "@/lib/dashboard/range";
import type { VisitReport } from "@/lib/dashboard/visits";
import { shortStamp } from "./day-label";
import { IconBadge } from "./Icons";
import { PageIntro } from "./PageIntro";

const STEP_TONE: Record<string, string> = {
  pageview: "bg-cyan/10 text-[#0891B2]",
  scroll: "bg-amber-500/10 text-amber-700",
  click: "bg-violet-500/10 text-violet-700",
  copy: "bg-emerald-500/10 text-emerald-700",
};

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
        lede="Each session is one agent visit. Open it to see the pages it fetched, in order. The list is the sessions inside the dates above."
      />
      {range}
      {report.kind === "older" ? (
        <PanelCard>
          <p className="text-sm text-muted">These dates are older than the kept history, so the sessions are gone.</p>
        </PanelCard>
      ) : report.visits.length === 0 ? (
        <PanelCard>
          <p className="text-sm text-muted">No agent sessions in this range.</p>
        </PanelCard>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[20rem_1fr]">
          <PanelCard>
            <div className="mb-3 flex items-center gap-2">
              <IconBadge name="visits" tint="amber" size="sm" />
              <h2 className="font-display text-base font-semibold tracking-tight text-ink">Sessions</h2>
              <span className="ml-auto text-sm tabular-nums text-muted">{report.visits.length}</span>
            </div>
            <ul data-scroll="list" className="max-h-[32rem] space-y-1 overflow-y-auto">
              {report.visits.map((visit) => {
                const on = visit.visitId === query.visit || (query.visit === null && visit.visitId === report.visits[0]?.visitId);
                return (
                  <li key={visit.visitId}>
                    <Link
                      href={dashboardHref(pathname, { ...query, visit: visit.visitId })}
                      aria-current={on ? "true" : undefined}
                      className={
                        on
                          ? "block rounded-xl bg-violet-500/10 px-3 py-2.5"
                          : "block rounded-xl px-3 py-2.5 hover:bg-surface"
                      }
                    >
                      <span className="block truncate text-sm font-medium text-ink" title={visit.agent}>
                        {visit.agent}
                      </span>
                      <span className="mt-0.5 block text-xs text-muted">{shortStamp(visit.at)}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </PanelCard>
          <PanelCard>
            <div className="mb-4 flex items-center gap-2">
              <IconBadge name="agents" tint="violet" size="sm" />
              <h2 className="font-display text-base font-semibold tracking-tight text-ink">This session</h2>
            </div>
            {report.steps.length === 0 ? (
              <p className="text-sm text-muted">This session did not open a page.</p>
            ) : (
              <ol className="space-y-3">
                {report.steps.map((step, i) => (
                  <li key={i} className="flex items-baseline gap-3 text-sm">
                    <span className="w-12 shrink-0 text-right text-xs tabular-nums text-muted">
                      {Math.floor(step.elapsedMs / 1000)}s
                    </span>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${STEP_TONE[step.type] ?? "bg-[#F1F5F9] text-ink"}`}
                    >
                      {step.type}
                    </span>
                    <span className="min-w-0 truncate text-ink" title={step.label}>
                      {step.label}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </PanelCard>
        </div>
      )}
    </div>
  );
}
