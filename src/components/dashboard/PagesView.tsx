// src/components/dashboard/PagesView.tsx
import type { PagesReport } from "@/lib/dashboard/pages";
import { PageIntro } from "./PageIntro";

type PathRow = PagesReport["paths"][number];

function Clicks({ row, note }: { row: PathRow; note: PagesReport["clicksNote"] }) {
  if (note === "older") return <p className="text-sm text-muted">Clicks from these dates are no longer kept.</p>;
  if (row.clicks.length === 0) return null;
  return (
    <ul className="mt-3 space-y-1 text-sm text-muted">
      {row.clicks.map((c) => (
        <li key={c.selector}>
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
    <div className="space-y-8">
      <PageIntro
        title="Pages"
        lede="Pages agents opened in this range. Blind spots are URLs on the sitemap that no agent opened in the last 30 days."
      />
      {range}
      {paths.length === 0 ? (
        <p className="text-sm text-muted">No agents opened a page in this range.</p>
      ) : (
        <ul className="space-y-3">
          {paths.map((path) => (
            <li key={path.path} className="rounded-2xl border border-line bg-white p-5 shadow-[var(--shadow-card)]">
              <div className="flex items-baseline justify-between gap-4">
                <span className="min-w-0 break-all font-mono text-sm">{path.path}</span>
                <span className="shrink-0 text-sm tabular-nums text-muted">
                  {path.pageviews} {path.pageviews === 1 ? "page view" : "page views"}
                </span>
              </div>
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-[#F1F5F9]">
                <div className="h-full rounded-full bg-cyan" style={{ width: `${Math.max(6, (path.pageviews / max) * 100)}%` }} />
              </div>
              {path.agents.some((agent) => agent.pageviews > 0) ? (
                <p className="mt-3 text-sm text-muted">
                  {path.agents
                    .filter((agent) => agent.pageviews > 0)
                    .map((agent) => `${agent.agent} (${agent.pageviews})`)
                    .join(", ")}
                  {path.moreAgents > 0 ? ` and ${path.moreAgents} more` : ""}
                </p>
              ) : null}
              {path.averageScroll !== null ? (
                <p className="mt-1 text-xs text-muted">Average scroll {path.averageScroll}%</p>
              ) : null}
              <Clicks row={path} note={clicksNote} />
            </li>
          ))}
        </ul>
      )}

      <section className="rounded-2xl border border-line bg-white p-6 shadow-[var(--shadow-card)]">
        <h2 className="font-display text-lg font-semibold tracking-tight">Blind spots</h2>
        <p className="mt-2 text-sm leading-6 text-muted">
          These are on the sitemap, and no agent fetched them in the last 30 days.
        </p>
        {"error" in blind ? (
          <p className="mt-4 text-sm text-muted">The sitemap could not be read.</p>
        ) : blind.paths.length === 0 ? (
          <p className="mt-4 text-sm text-muted">No blind spots. Agents have opened the sitemap URLs.</p>
        ) : (
          <ul className="mt-4 grid gap-x-8 gap-y-1.5 font-mono text-[13px] text-ink sm:grid-cols-2">
            {blind.paths.map((path) => (
              <li key={path} className="break-all">
                {path}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
