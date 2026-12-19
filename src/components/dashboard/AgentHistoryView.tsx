// src/components/dashboard/AgentHistoryView.tsx
import Link from "next/link";
import { PanelCard } from "@/app/sites/[id]/PeoplePanel";
import type { AgentHistory } from "@/lib/dashboard/agents";
import { dashboardHref, type DashboardQuery } from "@/lib/dashboard/range";
import { shortDay, shortStamp } from "./day-label";
import { IconBadge } from "./Icons";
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
          <PanelCard>
            <p className="text-sm text-muted">No sessions in this range.</p>
          </PanelCard>
        ) : (
          <PanelCard>
            <div className="mb-3 flex items-center gap-2">
              <IconBadge name="visits" tint="amber" size="sm" />
              <h2 className="font-display text-base font-semibold tracking-tight text-ink">Sessions</h2>
              <span className="ml-auto text-sm tabular-nums text-muted">{history.visits.length}</span>
            </div>
            <ul data-scroll="list" className="max-h-[32rem] space-y-1 overflow-y-auto">
              {history.visits.map((visit) => (
                <li key={visit.visitId}>
                  <Link
                    href={dashboardHref(`${base}/visits`, { ...query, visit: visit.visitId })}
                    className="flex items-baseline justify-between gap-4 rounded-xl px-3 py-2.5 text-sm hover:bg-surface"
                  >
                    <span className="font-medium text-ink">{shortStamp(visit.startedAt)}</span>
                    <span className="text-xs font-medium text-violet-600">Open the session</span>
                  </Link>
                </li>
              ))}
            </ul>
          </PanelCard>
        )
      ) : (
        <PanelCard>
          <div className="mb-3 flex items-center gap-2">
            <IconBadge name="visits" tint="amber" size="sm" />
            <h2 className="font-display text-base font-semibold tracking-tight text-ink">Daily totals</h2>
            <span className="ml-auto text-sm tabular-nums text-muted">{history.days.length}</span>
          </div>
          <p className="text-sm text-muted">These dates are older than the kept history, so each session is gone.</p>
          {history.days.length === 0 ? (
            <p className="mt-4 text-sm text-muted">No visits in this range.</p>
          ) : (
            <ul data-scroll="list" className="mt-4 max-h-[32rem] space-y-3 overflow-y-auto">
              {history.days.map((day) => (
                <li key={day.day} className="flex items-baseline justify-between gap-4 text-sm">
                  <span className="text-ink">{shortDay(day.day)}</span>
                  <span className="tabular-nums text-muted">
                    {day.visits} {day.visits === 1 ? "visit" : "visits"} · {day.pageviews}{" "}
                    {day.pageviews === 1 ? "page view" : "page views"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </PanelCard>
      )}
    </div>
  );
}
