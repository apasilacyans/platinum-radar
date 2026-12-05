// src/app/sites/[id]/page.tsx
import { notFound } from "next/navigation";
import { OverviewView } from "@/components/dashboard/OverviewView";
import { db } from "@/db";
import { requireUser } from "@/lib/auth/current";
import { loadOverview } from "@/lib/dashboard/overview";
import { parseDashboardQuery } from "@/lib/dashboard/range";
import { env } from "@/lib/env";
import { humanPanel } from "@/lib/human/queries";
import { listShareLinks } from "@/lib/share/links";
import { getSite } from "@/lib/sites/repo";
import { snippetTag } from "@/lib/sites/snippet-tag";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Repeated keys keep the first value, like URLSearchParams.get would for the first occurrence.
function toSearchParams(raw: Record<string, string | string[] | undefined>): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (first !== undefined) params.set(key, first);
  }
  return params;
}

export default async function SitePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const site = await getSite(db(), user.teamId, id);
  if (!site) notFound();

  const now = new Date();
  const query = parseDashboardQuery(toSearchParams(await searchParams), now);
  const [overview, panel, links] = await Promise.all([
    loadOverview(db(), { teamId: user.teamId, siteId: site.id }, query),
    humanPanel(db(), site.id, { from: query.from, to: query.to }),
    listShareLinks(db(), user.teamId, site.id),
  ]);
  const tag = snippetTag(env().APP_URL, site.publicKey);
  const robots = site.robotsTxt === null ? "could not be read" : site.robotsTxt === "" ? "none (everything allowed)" : "found";

  return (
    <main className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold">{site.domain}</h1>
        <p className="mt-1 text-sm text-slate-600">
          robots.txt: {robots} · llms.txt links: {site.llmsPaths.length}
        </p>
      </div>

      <OverviewView
        base={`/sites/${site.id}`}
        query={query}
        now={now}
        overview={overview}
        panel={panel}
        showInstall
        showShareLinks
        install={{ siteId: site.id, tag, since: now.toISOString() }}
        shareLinks={{
          siteId: site.id,
          links: links.map((l) => ({
            id: l.id,
            createdAt: l.createdAt.toISOString(),
            revokedAt: l.revokedAt ? l.revokedAt.toISOString() : null,
          })),
        }}
      />
    </main>
  );
}
