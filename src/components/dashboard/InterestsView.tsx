// src/components/dashboard/InterestsView.tsx
import type { InterestsReport } from "@/lib/dashboard/interests";

// Renders the InterestsReport only. Topics always show (path counts survive retention);
// when the raw events are gone a note says so instead of hiding the list.
export function InterestsView({ report }: { report: InterestsReport }) {
  return (
    <div className="space-y-4">
      {report.rawNote === "older" ? <p className="text-sm text-slate-600">Older than retention.</p> : null}
      {report.topics.length === 0 ? (
        <p className="text-sm text-slate-600">No interests in this range.</p>
      ) : (
        <ul className="space-y-1 text-sm">
          {report.topics.map((t) => (
            <li key={t.topic} className="flex gap-4">
              <span className="w-24 shrink-0 font-medium">{t.topic}</span>
              <span className="text-slate-600">{t.count}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
