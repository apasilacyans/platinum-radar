// src/components/dashboard/PagesView.tsx
import type { PagesReport } from "@/lib/dashboard/pages";

type PathRow = PagesReport["paths"][number];

function Clicks({ row, note }: { row: PathRow; note: PagesReport["clicksNote"] }) {
  if (note === "older") return <p className="text-slate-600">Older than retention.</p>;
  if (row.clicks.length === 0) return null;
  return (
    <ul className="space-y-1">
      {row.clicks.map((c) => (
        <li key={c.selector}>
          <code>{c.selector}</code> <span className="text-slate-600">&lt;{c.tag}&gt;</span>
          {c.text ? <> “{c.text}”</> : null} ×{c.count}
        </li>
      ))}
    </ul>
  );
}

// Renders the PagesReport only: paths agents read, their clicks, and sitemap blind spots.
export function PagesView({ paths, clicksNote, blind }: PagesReport) {
  return (
    <div className="space-y-8">
      {paths.length === 0 ? (
        <p className="text-sm text-slate-600">No agents in this range.</p>
      ) : (
        <ul className="space-y-4">
          {paths.map((p) => (
            <li key={p.path} className="space-y-2 border-b pb-4 text-sm">
              <div className="flex flex-wrap items-baseline gap-x-4">
                <span className="font-medium break-all">{p.path}</span>
                <span>{p.pageviews} pageviews</span>
                {p.averageScroll !== null ? <span>Average scroll {Math.round(p.averageScroll)}%</span> : null}
              </div>
              <p className="text-slate-600">
                {p.agents.map((a) => `${a.agent} (${a.pageviews})`).join(", ")}
                {p.moreAgents > 0 ? ` and ${p.moreAgents} more` : ""}
              </p>
              <Clicks row={p} note={clicksNote} />
            </li>
          ))}
        </ul>
      )}

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Blind spots (last 30 days)</h2>
        {"error" in blind ? (
          <p className="text-sm text-slate-600">Sitemap could not be read.</p>
        ) : (
          <ul className="space-y-1 text-sm">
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
