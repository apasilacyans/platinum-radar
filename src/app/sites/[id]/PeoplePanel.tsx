// src/app/sites/[id]/PeoplePanel.tsx
import type { HumanPanel } from "@/lib/human/queries";

type Summary = HumanPanel["summary"];

function bounceRate(s: Summary): number {
  return s.visits === 0 ? 0 : s.bounces / s.visits;
}

function avgSeconds(s: Summary): number {
  return s.visits === 0 ? 0 : Math.floor(s.engagedSeconds / s.visits);
}

// Change versus the previous window; omitted when the previous value is 0 (no base to compare).
function Change({ now, before }: { now: number; before: number }) {
  if (before === 0) return null;
  const pct = ((now - before) / before) * 100;
  const sign = pct > 0 ? "+" : "";
  return (
    <span className="ml-2 text-xs text-slate-500">
      {sign}
      {Math.round(pct)}%
    </span>
  );
}

const percent = (n: number) => `${Math.round(n * 100)}%`;
const seconds = (n: number) => `${n}s`;

function Stat({
  label,
  value,
  note,
  change,
}: {
  label: string;
  value: string;
  note?: string;
  change?: React.ReactNode;
}) {
  return (
    <div>
      <div className="text-sm text-slate-500">{label}</div>
      <div className="text-2xl font-semibold">
        {value}
        {change}
      </div>
      {note ? <div className="text-xs text-slate-500">{note}</div> : null}
    </div>
  );
}

function List({
  title,
  rows,
  empty,
}: {
  title: string;
  rows: { label: string; detail?: string; pageviews: number }[];
  empty: string | null;
}) {
  return (
    <div>
      <h3 className="mb-2 text-sm font-medium">{title}</h3>
      {rows.length === 0 ? (
        empty ? <p className="text-sm text-slate-600">{empty}</p> : null
      ) : (
        <ul className="text-sm">
          {rows.map((r) => (
            <li key={r.label} className="flex justify-between gap-4">
              <span className="min-w-0">
                <span className="block truncate">{r.label}</span>
                {r.detail ? <span className="block truncate text-xs text-slate-500">{r.detail}</span> : null}
              </span>
              <span>{r.pageviews}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function PeoplePanel({ panel, heading }: { panel: HumanPanel; heading: string }) {
  const { summary: s, previous: p } = panel;
  // The owner page only renders this panel once the site has been seen; a share viewer renders it
  // regardless, so an unseen site shows the same empty copy instead of blank lists.
  const empty = s.pageviews === 0 ? "No people in this range." : null;
  const devices = panel.devices.map((d) => ({
    label: d.device,
    detail: `${d.browser} · ${d.os}`,
    pageviews: d.pageviews,
  }));
  // Bar widths are relative to the busiest day; the counts beside each bar carry the exact numbers.
  const maxDay = Math.max(1, ...panel.days.flatMap((d) => [d.humans, d.agents]));

  return (
    <section className="space-y-6 rounded-xl bg-white p-6 shadow">
      <h2 className="font-medium">{heading}</h2>
      <div className="grid grid-cols-2 gap-6 md:grid-cols-5">
        <Stat
          label="Unique visitors"
          value={String(s.uniques)}
          note="Counted once per day"
          change={<Change now={s.uniques} before={p.uniques} />}
        />
        <Stat
          label="Visits"
          value={String(s.visits)}
          note="Visits split at midnight"
          change={<Change now={s.visits} before={p.visits} />}
        />
        <Stat
          label="Page views"
          value={String(s.pageviews)}
          change={<Change now={s.pageviews} before={p.pageviews} />}
        />
        <Stat
          label="Bounce rate"
          value={percent(bounceRate(s))}
          change={<Change now={bounceRate(s)} before={bounceRate(p)} />}
        />
        <Stat
          label="Avg. time on site"
          value={seconds(avgSeconds(s))}
          change={<Change now={avgSeconds(s)} before={avgSeconds(p)} />}
        />
      </div>

      <div>
        <h3 className="mb-2 text-sm font-medium">Page views by day (UTC)</h3>
        <div className="mb-2 flex gap-4 text-xs text-slate-500">
          <span className="flex items-center gap-1">
            <span className="inline-block h-2 w-2 rounded-sm bg-slate-700" /> People
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-2 w-2 rounded-sm bg-slate-300" /> Agents
          </span>
        </div>
        <ul className="space-y-2 text-sm">
          {panel.days.map((d) => (
            <li key={d.day} className="grid grid-cols-[5.5rem_1fr] items-center gap-3">
              <span className="text-slate-500">{d.day}</span>
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <div className="h-2 rounded-sm bg-slate-700" style={{ width: `${(d.humans / maxDay) * 70}%` }} />
                  <span>{d.humans === 1 ? "1 page view" : `${d.humans} page views`}</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="h-2 rounded-sm bg-slate-300" style={{ width: `${(d.agents / maxDay) * 70}%` }} />
                  <span className="text-slate-600">
                    {d.agents === 1 ? "1 page view" : `${d.agents} page views`}
                  </span>
                </div>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <List title="Pages" rows={panel.pages} empty={empty} />
        <List title="Sources" rows={panel.sources} empty={empty} />
        <List title="Countries" rows={panel.countries} empty={empty} />
        <List title="Devices" rows={devices} empty={empty} />
      </div>
    </section>
  );
}
