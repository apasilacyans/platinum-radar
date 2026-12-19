// src/app/sites/[id]/PeoplePanel.tsx
import { DualBarChart } from "@/components/dashboard/DualAreaChart";
import { Glyph, IconBadge, type IconName, type Tint } from "@/components/dashboard/Icons";
import { RankBars } from "@/components/dashboard/RankBars";
import { shortDay } from "@/components/dashboard/day-label";
import type { HumanPanel } from "@/lib/human/queries";

type Summary = HumanPanel["summary"];

function bounceRate(s: Summary): number {
  return s.visits === 0 ? 0 : s.bounces / s.visits;
}

function avgSeconds(s: Summary): number {
  return s.visits === 0 ? 0 : Math.floor(s.engagedSeconds / s.visits);
}

// Change versus the previous window. A first reading, with nothing before it, says New.
// Bounce treats a rise as the worse direction.
function Change({ now, before, lowerIsBetter = false }: { now: number; before: number; lowerIsBetter?: boolean }) {
  if (before === 0) {
    if (now === 0) return <p className="mt-2 text-xs font-semibold text-muted">0% vs prev.</p>;
    return <p className="mt-2 text-xs font-semibold text-emerald-600">▲ New</p>;
  }
  const pct = Math.round(((now - before) / before) * 100);
  if (pct === 0) return <p className="mt-2 text-xs font-semibold text-muted">0% vs prev.</p>;
  const up = pct > 0;
  const good = lowerIsBetter ? !up : up;
  return (
    <p className={`mt-2 text-xs font-semibold tabular-nums ${good ? "text-emerald-600" : "text-red-500"}`}>
      {up ? "▲" : "▼"} {Math.abs(pct)}% vs prev.
    </p>
  );
}

const percent = (n: number) => `${Math.round(n * 100)}%`;
const seconds = (n: number) => `${n}s`;

const NICE: Record<string, string> = {
  macos: "macOS",
  ios: "iOS",
  ipados: "iPadOS",
  chrome: "Chrome",
  safari: "Safari",
  firefox: "Firefox",
  edge: "Edge",
  windows: "Windows",
  linux: "Linux",
  android: "Android",
  desktop: "Desktop",
  mobile: "Mobile",
  tablet: "Tablet",
  unknown: "Unknown",
};

function nice(value: string): string {
  return NICE[value.toLowerCase()] ?? value.charAt(0).toUpperCase() + value.slice(1);
}

export function PanelCard({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-line bg-white p-5 shadow-[var(--shadow-card)] ${className}`}>
      {children}
    </section>
  );
}

function MetricCard({
  label,
  value,
  note,
  change,
  accent,
  icon,
  featured,
}: {
  label: string;
  value: string;
  note?: string;
  change?: React.ReactNode;
  accent: Tint;
  icon: IconName;
  featured?: boolean;
}) {
  return (
    <div
      className={`relative rounded-2xl bg-white p-5 shadow-[var(--shadow-card)] ${
        featured ? "ring-2 ring-cyan" : "border border-line"
      }`}
    >
      <span className="absolute right-4 top-4">
        <IconBadge name={icon} tint={accent} />
      </span>
      <p className="pr-12 text-sm text-muted">{label}</p>
      <p className="mt-2 font-display text-4xl font-bold tracking-tight text-ink tabular-nums">{value}</p>
      {change}
      {note ? <p className="mt-1 text-xs text-muted">{note}</p> : null}
    </div>
  );
}

function BounceRing({ rate }: { rate: number }) {
  const radius = 26;
  const circumference = 2 * Math.PI * radius;
  const filled = Math.max(0, Math.min(1, rate)) * circumference;
  return (
    <svg viewBox="0 0 72 72" className="h-16 w-16 shrink-0" aria-hidden="true">
      <circle cx="36" cy="36" r={radius} fill="none" stroke="#F1F5F9" strokeWidth="6" />
      <circle
        cx="36"
        cy="36"
        r={radius}
        fill="none"
        stroke="#F59E0B"
        strokeWidth="6"
        strokeLinecap="round"
        strokeDasharray={`${filled} ${circumference - filled}`}
        transform="rotate(-90 36 36)"
      />
    </svg>
  );
}

export function PeoplePanel({
  panel,
  from,
  to,
  aside,
  spotlight,
}: {
  panel: HumanPanel;
  from: string;
  to: string;
  aside?: React.ReactNode;
  // Third card on the bounce / time row. Overview passes Top agents.
  spotlight?: React.ReactNode;
}) {
  const { summary: s, previous: p } = panel;
  const agentViews = panel.days.reduce((sum, day) => sum + day.agents, 0);
  // An unseen site shows the same empty copy instead of blank lists.
  const empty = s.pageviews === 0 ? "No people in this range." : null;
  const devices = panel.devices.map((d) => ({
    label: `${nice(d.device)} · ${nice(d.browser)} · ${nice(d.os)}`,
    value: d.pageviews,
  }));
  const bounce = bounceRate(s);

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard
          label="People"
          value={String(s.pageviews)}
          note="page views"
          accent="cyan"
          icon="people"
          featured
          change={<Change now={s.pageviews} before={p.pageviews} />}
        />
        <MetricCard
          label="Agents"
          value={String(agentViews)}
          note="page views"
          accent="violet"
          icon="agents"
          change={<Change now={agentViews} before={panel.previousAgents} />}
        />
        <MetricCard
          label="Unique visitors"
          value={String(s.uniques)}
          note="Counted once per day"
          accent="emerald"
          icon="uniques"
          change={<Change now={s.uniques} before={p.uniques} />}
        />
        <MetricCard
          label="Visits"
          value={String(s.visits)}
          note="People only. Visits split at midnight"
          accent="amber"
          icon="visits"
          change={<Change now={s.visits} before={p.visits} />}
        />
      </div>

      <div className={`grid items-stretch gap-4 ${spotlight ? "lg:grid-cols-3" : "sm:grid-cols-2"}`}>
        <PanelCard className="h-full">
          <div className="flex h-full items-center justify-between gap-4">
            <div>
              <p className="flex items-center gap-2 text-sm text-muted">
                <IconBadge name="bounce" tint="amber" size="sm" />
                Bounce rate
              </p>
              <p className="mt-2 font-display text-4xl font-bold tracking-tight text-ink tabular-nums">{percent(bounce)}</p>
              <Change now={bounce} before={bounceRate(p)} lowerIsBetter />
            </div>
            <BounceRing rate={bounce} />
          </div>
        </PanelCard>
        <PanelCard className="h-full">
          <p className="flex items-center gap-2 text-sm text-muted">
            <IconBadge name="time" tint="cyan" size="sm" />
            Avg. time on site
          </p>
          <p className="mt-2 font-display text-4xl font-bold tracking-tight text-ink tabular-nums">{seconds(avgSeconds(s))}</p>
          <Change now={avgSeconds(s)} before={avgSeconds(p)} />
        </PanelCard>
        {spotlight}
      </div>

      <PanelCard>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-display text-base font-semibold tracking-tight">Page views by day</h3>
          <p className="text-sm text-muted">
            {shortDay(from)} – {shortDay(to)}
          </p>
        </div>
        <div className="mb-2 flex gap-4 text-xs text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-3 rounded-sm bg-cyan" /> People, left scale
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-4 rounded-full bg-violet-500" /> Agents, right scale
          </span>
        </div>
        <DualBarChart days={panel.days} />
      </PanelCard>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <PanelCard>
          <RankBars
            title="Pages"
            rows={panel.pages.map((r) => ({ label: r.label, value: r.pageviews }))}
            empty={empty}
            icon={<Glyph name="pages" className="h-4 w-4 text-[#0891B2]" />}
          />
        </PanelCard>
        <PanelCard>
          <RankBars
            title="Sources"
            rows={panel.sources.map((r) => ({ label: r.label, value: r.pageviews }))}
            empty={empty}
            color="#F59E0B"
            icon={<Glyph name="sources" className="h-4 w-4 text-amber-600" />}
          />
        </PanelCard>
        <PanelCard>
          <RankBars
            title="Countries"
            rows={panel.countries.map((r) => ({ label: r.label, value: r.pageviews }))}
            empty={empty}
            color="#10B981"
            icon={<Glyph name="countries" className="h-4 w-4 text-emerald-600" />}
          />
        </PanelCard>
        <PanelCard>
          <RankBars
            title="Devices"
            rows={devices}
            empty={empty}
            color="#6366F1"
            icon={<Glyph name="devices" className="h-4 w-4 text-indigo-500" />}
          />
        </PanelCard>
        {aside}
      </div>
    </div>
  );
}
