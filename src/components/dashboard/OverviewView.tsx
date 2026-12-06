// src/components/dashboard/OverviewView.tsx
import { InstallWait } from "@/app/sites/[id]/InstallWait";
import { PeoplePanel } from "@/app/sites/[id]/PeoplePanel";
import type { Overview } from "@/lib/dashboard/overview";
import type { DashboardQuery } from "@/lib/dashboard/range";
import { sharePercents } from "@/lib/dashboard/shares";
import type { HumanPanel } from "@/lib/human/queries";
import { Nav } from "./Nav";
import { RangeLinks } from "./RangeLinks";
import { ShareLinkList } from "./ShareLinkList";

type Install = { siteId: string; tag: string; since: string };
type Links = { siteId: string; links: { id: string; createdAt: string; revokedAt: string | null }[] };

const label = (value: string) => value.replace(/_/g, " ");

function Bar({ visits, max, tone }: { visits: number; max: number; tone: string }) {
  // Width is relative to the busiest category on any day; the count beside the bar is the exact number.
  return <div className={`h-2 rounded-sm ${tone}`} style={{ width: `${(visits / max) * 70}%` }} />;
}

function Ranked({
  title,
  rows,
  empty,
  suffix = "",
}: {
  title: string;
  rows: { label: string; value: number }[];
  empty: string;
  suffix?: string;
}) {
  return (
    <div>
      <h3 className="mb-2 text-sm font-medium">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-sm text-slate-600">{empty}</p>
      ) : (
        <ul className="text-sm">
          {rows.map((r) => (
            <li key={r.label} className="flex justify-between gap-4">
              <span className="min-w-0 truncate">{r.label}</span>
              <span>
                {r.value}
                {suffix}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// `base` is the path the overview lives at: /sites/<id> for the owner, /s/<token> for a share viewer.
// Install and share-link controls are owner-only, so a share viewer passes both flags false.
export function OverviewView({
  base,
  query,
  now,
  overview,
  panel,
  showInstall,
  showShareLinks,
  install,
  shareLinks,
}: {
  base: string;
  query: DashboardQuery;
  now: Date;
  overview: Overview;
  panel: HumanPanel;
  showInstall: boolean;
  showShareLinks: boolean;
  install?: Install;
  shareLinks?: Links;
}) {
  const maxVisits = Math.max(1, ...overview.days.flatMap((d) => d.categories.map((c) => c.visits)));
  const verificationShares = sharePercents(overview.verification.map((v) => v.visits));

  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <Nav base={base} query={query} active="Overview" />
        <RangeLinks pathname={base} query={query} now={now} />
      </div>

      {showInstall && install ? (
        <section className="rounded-xl bg-white p-6 shadow">
          <h2 className="mb-2 font-medium">Install</h2>
          {panel.seen ? (
            <pre className="overflow-x-auto rounded bg-slate-900 p-4 text-sm text-slate-100">{install.tag}</pre>
          ) : (
            <InstallWait siteId={install.siteId} tag={install.tag} since={install.since} />
          )}
        </section>
      ) : null}

      <section className="space-y-6 rounded-xl bg-white p-6 shadow">
        <h2 className="font-medium">
          Agent visits ({query.from} to {query.to})
        </h2>
        <ul className="space-y-2 text-sm">
          {overview.days.map((d) => (
            <li key={d.day} className="grid grid-cols-[5.5rem_1fr] items-start gap-3">
              <span className="text-slate-500">{d.day}</span>
              <div className="space-y-1">
                {d.categories
                  .filter((c) => c.visits > 0)
                  .map((c) => (
                    <div key={c.category} className="flex items-center gap-2">
                      <Bar visits={c.visits} max={maxVisits} tone="bg-slate-700" />
                      <span>{c.visits}</span>
                      <span className="text-xs text-slate-500">{label(c.category)}</span>
                    </div>
                  ))}
              </div>
            </li>
          ))}
        </ul>

        <div className="grid gap-6 md:grid-cols-2">
          <Ranked
            title="Top agents"
            rows={overview.agents.map((a) => ({ label: a.agent, value: a.visits }))}
            empty="No agents in this range."
          />
          <Ranked
            title="Verification"
            rows={overview.verification.map((v, i) => ({
              label: v.verification,
              value: verificationShares[i],
            }))}
            empty="No agents in this range."
            suffix="%"
          />
          <div>
            <h3 className="mb-2 text-sm font-medium">New agents</h3>
            {overview.newcomers.length === 0 ? (
              <p className="text-sm text-slate-600">None first seen in this range.</p>
            ) : (
              <ul className="text-sm">
                {overview.newcomers.map((name) => (
                  <li key={name}>{name}</li>
                ))}
              </ul>
            )}
          </div>
          <Ranked
            title="Visitors sent by AI answers"
            rows={overview.referrals.map((r) => ({ label: r.source, value: r.count }))}
            empty="None in this range."
          />
        </div>
      </section>

      {/* The owner sees InstallWait in place of the panel until the site has been seen. A share viewer
          has no install block, so the panel always shows, with its own empty copy. */}
      {panel.seen || !showInstall ? (
        <PeoplePanel panel={panel} heading={`People (${query.from} to ${query.to})`} />
      ) : null}

      {showShareLinks && shareLinks ? <ShareLinkList siteId={shareLinks.siteId} links={shareLinks.links} /> : null}
    </div>
  );
}
