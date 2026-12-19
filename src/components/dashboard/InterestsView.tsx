// src/components/dashboard/InterestsView.tsx
import type { InterestsReport } from "@/lib/dashboard/interests";
import { PageIntro } from "./PageIntro";
import { RankBars } from "./RankBars";

// Renders the InterestsReport only. Topics always show (path counts survive retention);
// when the raw events are gone a note says so instead of hiding the list.
export function InterestsView({ report, range }: { report: InterestsReport; range?: React.ReactNode }) {
  return (
    <div className="space-y-6">
      <PageIntro
        title="Interests"
        lede="Topics agents looked at, taken from the paths they fetched. A higher count means more fetches in that topic."
      />
      {range}
      {report.rawNote === "older" ? (
        <p className="text-sm text-muted">The individual fetches are older than the kept history. The topic counts remain.</p>
      ) : null}
      <section className="rounded-2xl border border-line bg-white p-6 shadow-[var(--shadow-card)]">
        <RankBars
          title="Topics"
          rows={report.topics.map((topic) => ({ label: topic.topic, value: topic.count }))}
          empty="No interests in this range."
        />
      </section>
    </div>
  );
}
