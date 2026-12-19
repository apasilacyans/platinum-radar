// src/components/dashboard/InterestsView.tsx
import { PanelCard } from "@/app/sites/[id]/PeoplePanel";
import type { InterestsReport } from "@/lib/dashboard/interests";
import { Glyph, IconBadge } from "./Icons";
import { PageIntro } from "./PageIntro";
import { RankBars } from "./RankBars";

// Renders the InterestsReport only. Topics always show (path counts survive retention);
// when the raw events are gone a note says so instead of hiding the list.
export function InterestsView({ report, range }: { report: InterestsReport; range?: React.ReactNode }) {
  const fetches = report.topics.reduce((sum, topic) => sum + topic.count, 0);
  const top = report.topics.reduce<(typeof report.topics)[number] | null>(
    (best, topic) => (best === null || topic.count > best.count ? topic : best),
    null,
  );

  return (
    <div className="space-y-6">
      <PageIntro
        title="Interests"
        lede="Topics agents looked at, taken from the paths they fetched. A higher count means more fetches in that topic."
      />
      {range}
      {report.rawNote === "older" ? (
        <PanelCard>
          <p className="text-sm text-muted">The individual fetches are older than the kept history. The topic counts remain.</p>
        </PanelCard>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="relative rounded-2xl border border-line bg-white p-5 shadow-[var(--shadow-card)]">
          <span className="absolute right-4 top-4">
            <IconBadge name="interests" tint="emerald" />
          </span>
          <p className="pr-12 text-sm text-muted">Fetches</p>
          <p className="mt-2 font-display text-4xl font-bold tracking-tight text-ink tabular-nums">{fetches}</p>
        </div>
        <div className="relative rounded-2xl border border-line bg-white p-5 shadow-[var(--shadow-card)]">
          <span className="absolute right-4 top-4">
            <IconBadge name="sparkles" tint="violet" />
          </span>
          <p className="pr-12 text-sm text-muted">Top topic</p>
          <p className="mt-2 truncate font-display text-4xl font-bold tracking-tight text-ink" title={top?.topic}>
            {top && top.count > 0 ? top.topic : "—"}
          </p>
        </div>
      </div>
      <PanelCard>
        <RankBars
          title="Topics"
          rows={report.topics.map((topic) => ({ label: topic.topic, value: topic.count }))}
          empty="No interests in this range."
          color="#10B981"
          icon={<Glyph name="interests" className="h-4 w-4 text-emerald-600" />}
        />
      </PanelCard>
    </div>
  );
}
