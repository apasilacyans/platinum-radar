// src/components/dashboard/OverviewView.tsx
import { PanelCard, PeoplePanel } from "@/app/sites/[id]/PeoplePanel";
import type { Overview } from "@/lib/dashboard/overview";
import type { DashboardQuery } from "@/lib/dashboard/range";
import { sharePercents } from "@/lib/dashboard/shares";
import type { HumanPanel } from "@/lib/human/queries";
import { Glyph } from "./Icons";
import { PageIntro } from "./PageIntro";
import { RankBars } from "./RankBars";
import { RangeLinks } from "./RangeLinks";
import { ShareLinkList } from "./ShareLinkList";

type Links = { siteId: string; links: { id: string; createdAt: string; revokedAt: string | null }[] };

// `base` is the path the overview lives at: /sites/<id> for the owner, /s/<token> for a share viewer.
// Share-link controls are owner-only. The install guide lives on its own page.
export function OverviewView({
  base,
  query,
  now,
  overview,
  panel,
  showShareLinks,
  shareLinks,
  note,
}: {
  base: string;
  query: DashboardQuery;
  now: Date;
  overview: Overview;
  panel: HumanPanel;
  showShareLinks: boolean;
  shareLinks?: Links;
  note?: string;
}) {
  const verificationShares = sharePercents(overview.verification.map((v) => v.visits));

  return (
    <div className="space-y-8">
      <PageIntro
        title="Overview"
        lede="People and agents, counted separately. Cyan is a person. Violet is an agent fetching the site. The two are never added together."
      />
      {note ? <p className="text-sm text-muted">{note}</p> : null}
      <RangeLinks pathname={base} query={query} now={now} />

      <PeoplePanel
        panel={panel}
        from={query.from}
        to={query.to}
        spotlight={
          <PanelCard className="h-full">
            <RankBars
              title="Top agents"
              rows={overview.agents.map((a) => ({ label: a.agent, value: a.visits }))}
              empty="No agents in this range."
              format={(n) => `${n} ${n === 1 ? "visit" : "visits"}`}
              color="#8B5CF6"
              icon={<Glyph name="agents" className="h-4 w-4 text-violet-600" />}
            />
          </PanelCard>
        }
        aside={
          <>
            <PanelCard>
              <RankBars
                title="Verification"
                rows={overview.verification.map((v, i) => ({
                  label: v.verification,
                  value: verificationShares[i],
                }))}
                empty="No agents in this range."
                format={(n) => `${n}%`}
                color="#6366F1"
                icon={<Glyph name="shield" className="h-4 w-4 text-indigo-500" />}
              />
            </PanelCard>
            <PanelCard>
              <h3 className="mb-4 flex items-center gap-2 font-display text-base font-semibold tracking-tight text-ink">
                <Glyph name="sparkles" className="h-4 w-4 text-violet-600" />
                New agents
              </h3>
              {overview.newcomers.length === 0 ? (
                <p className="text-sm text-muted">None first seen in this range.</p>
              ) : (
                <ul className="flex flex-wrap gap-2">
                  {overview.newcomers.map((name) => (
                    <li key={name} className="rounded-full bg-[#F1F5F9] px-3 py-1 text-sm font-medium">
                      {name}
                    </li>
                  ))}
                </ul>
              )}
            </PanelCard>
            <PanelCard>
              <RankBars
                title="Visitors sent by AI answers"
                rows={overview.referrals.map((r) => ({ label: r.source, value: r.count }))}
                empty="None in this range."
                color="#10B981"
                icon={<Glyph name="sparkles" className="h-4 w-4 text-emerald-600" />}
              />
            </PanelCard>
          </>
        }
      />

      {showShareLinks && shareLinks ? <ShareLinkList siteId={shareLinks.siteId} links={shareLinks.links} /> : null}
    </div>
  );
}
