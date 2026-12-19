// src/components/dashboard/PagesView.tsx
import { PanelCard } from "@/app/sites/[id]/PeoplePanel";
import type { PagesReport } from "@/lib/dashboard/pages";
import { Glyph } from "./Icons";
import { PageIntro } from "./PageIntro";

type PathRow = PagesReport["paths"][number];

function Clicks({ row, note }: { row: PathRow; note: PagesReport["clicksNote"] }) {
  if (note === "older") return <p className="mt-3 text-sm text-muted">Clicks from these dates are no longer kept.</p>;
  if (row.clicks.length === 0) return null;
  return (
    <ul className="mt-3 space-y-1.5 text-sm text-muted">
      {row.clicks.map((c) => (
        <li
          key={c.selector}
          className="truncate text-sm text-muted"
          title={`${c.selector} <${c.tag}>${c.text ? ` “${c.text}”` : ""} ×${c.count}`}
        >
          <code className="text-ink">{c.selector}</code> &lt;{c.tag}&gt;
          {c.text ? ` “${c.text}”` : ""} ×{c.count}
        </li>
      ))}
    </ul>
  );
}

// Renders the PagesReport only: paths agents read, their clicks, and sitemap blind spots.
export function PagesView({
  paths,
  clicksNote,
  blind,
  range,
}: PagesReport & { range?: React.ReactNode }) {
  const max = Math.max(1, ...paths.map((path) => path.pageviews));
  return (
    <div className="space-y-6">
      <PageIntro
        title="Pages"
        lede="Pages agents opened in this range. Blind spots are URLs on the sitemap that no agent opened in the last 30 days."
      />
      {range}
      {paths.length === 0 ? (
        <PanelCard>
          <p className="text-sm text-muted">No agents opened a page in this range.</p>
        </PanelCard>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          {paths.map((path) => (
            <PanelCard key={path.path}>
              <div className="flex items-baseline justify-between gap-4">
                <span className="min-w-0 truncate font-mono text-sm text-ink" title={path.path}>
                  {path.path}
                </span>
                <span className="shrink-0 text-right">
                  <span className="block font-display text-lg font-bold tabular-nums text-ink">{path.pageviews}</span>
                  <span className="block text-xs text-muted">{path.pageviews === 1 ? "page view" : "page views"}</span>
                </span>
              </div>
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-[#F1F5F9]">
                <div
                  className="h-full rounded-full bg-cyan"
                  style={{ width: `${path.pageviews === 0 ? 0 : Math.max(6, (path.pageviews / max) * 100)}%` }}
                />
              </div>
              {path.agents.some((agent) => agent.pageviews > 0) ? (
                <ul className="mt-3 flex flex-wrap gap-2">
                  {path.agents
                    .filter((agent) => agent.pageviews > 0)
                    .map((agent) => (
                      <li key={agent.agent} className="rounded-full bg-violet-500/10 px-2.5 py-1 text-xs font-medium text-violet-700">
                        {agent.agent} · {agent.pageviews}
                      </li>
                    ))}
                  {path.moreAgents > 0 ? (
                    <li className="rounded-full bg-[#F1F5F9] px-2.5 py-1 text-xs font-medium text-muted">
                      and {path.moreAgents} more
                    </li>
                  ) : null}
                </ul>
              ) : null}
              {path.averageScroll !== null ? (
                <p className="mt-2 text-xs text-muted">Average scroll {path.averageScroll}%</p>
              ) : null}
              <Clicks row={path} note={clicksNote} />
            </PanelCard>
          ))}
        </div>
      )}

      <PanelCard>
        <h2 className="flex items-center gap-2 font-display text-base font-semibold tracking-tight text-ink">
          <Glyph name="pages" className="h-4 w-4 text-amber-600" />
          Blind spots
        </h2>
        <p className="mt-2 text-sm leading-6 text-muted">
          These are on the sitemap, and no agent fetched them in the last 30 days.
        </p>
        {"error" in blind ? (
          <p className="mt-4 text-sm text-muted">The sitemap could not be read.</p>
        ) : blind.paths.length === 0 ? (
          <p className="mt-4 text-sm text-muted">No blind spots. Agents have opened the sitemap URLs.</p>
        ) : (
          <ul className="mt-4 grid gap-x-8 gap-y-2 sm:grid-cols-2">
            {blind.paths.map((path) => (
              <li key={path} className="truncate font-mono text-[13px] text-ink" title={path}>
                {path}
              </li>
            ))}
          </ul>
        )}
      </PanelCard>
    </div>
  );
}
