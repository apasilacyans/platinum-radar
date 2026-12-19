// src/components/dashboard/AgentsView.tsx
import Link from "next/link";
import { PanelCard } from "@/app/sites/[id]/PeoplePanel";
import type { AgentRow } from "@/lib/dashboard/agents";
import { dashboardHref, type DashboardQuery } from "@/lib/dashboard/range";
import { shortDay } from "./day-label";
import { Glyph, IconBadge } from "./Icons";
import { PageIntro } from "./PageIntro";

function Stat({
  label,
  value,
  icon,
  tint,
}: {
  label: string;
  value: string;
  icon: "agents" | "visits" | "shield";
  tint: "violet" | "amber" | "emerald";
}) {
  return (
    <div className="relative rounded-2xl border border-line bg-white p-5 shadow-[var(--shadow-card)]">
      <span className="absolute right-4 top-4">
        <IconBadge name={icon} tint={tint} />
      </span>
      <p className="pr-12 text-sm text-muted">{label}</p>
      <p className="mt-2 font-display text-4xl font-bold tracking-tight text-ink tabular-nums">{value}</p>
    </div>
  );
}

// `base` is `/sites/<id>` for the owner; the agent card links to that agent's history page.
export function AgentsView({
  base,
  query,
  agents,
  range,
}: {
  base: string;
  query: DashboardQuery;
  agents: AgentRow[];
  range?: React.ReactNode;
}) {
  const visits = agents.reduce((sum, agent) => sum + agent.visits, 0);
  // Verified is weighted by visits, so a busy agent counts more than a one-visit agent.
  const verified =
    visits === 0 ? 0 : Math.round(agents.reduce((sum, agent) => sum + agent.verifiedPercent * agent.visits, 0) / visits);

  return (
    <div className="space-y-6">
      <PageIntro
        title="Agents"
        lede="Every agent that fetched the site in this range. Verified means the fetch came from that agent's own network. Open a name to see its sessions."
      />
      {range}
      {agents.length === 0 ? (
        <PanelCard>
          <p className="text-sm text-muted">No agents in this range.</p>
        </PanelCard>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Stat label="Agents" value={String(agents.length)} icon="agents" tint="violet" />
            <Stat label="Visits" value={String(visits)} icon="visits" tint="amber" />
            <Stat label="Verified" value={`${verified}%`} icon="shield" tint="emerald" />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            {agents.map((agent) => (
              <Link
                key={agent.agent}
                href={dashboardHref(`${base}/agents/${encodeURIComponent(agent.agent)}`, query)}
                className="rounded-2xl border border-line bg-white p-5 shadow-[var(--shadow-card)] hover:ring-2 hover:ring-violet-500/30"
              >
                <div className="flex items-start gap-3">
                  <IconBadge name="agents" tint="violet" size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-display text-lg font-semibold tracking-tight text-ink" title={agent.agent}>
                      {agent.agent}
                    </p>
                    <p className="mt-0.5 text-xs text-muted">
                      First seen {shortDay(agent.firstSeen)} · Last seen {shortDay(agent.lastSeen)}
                    </p>
                  </div>
                  <span className="shrink-0 text-xs font-medium text-violet-600">Sessions</span>
                </div>
                <dl className="mt-4 grid grid-cols-3 gap-3 text-sm">
                  <div>
                    <dt className="text-xs text-muted">Visits</dt>
                    <dd className="mt-1 font-display text-2xl font-bold tabular-nums text-ink">{agent.visits}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">Pages</dt>
                    <dd className="mt-1 font-display text-2xl font-bold tabular-nums text-ink">{agent.pages}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">Verified</dt>
                    <dd className="mt-1 font-display text-2xl font-bold tabular-nums text-ink">{agent.verifiedPercent}%</dd>
                  </div>
                </dl>
                <p className="mt-3 flex items-center gap-2 text-xs text-muted">
                  <Glyph name="pages" className="h-3.5 w-3.5" />
                  Robots {agent.robotsViolations} · llms.txt {agent.llmsHits}
                </p>
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
