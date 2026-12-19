// src/app/sites/[id]/install/page.tsx
import { notFound } from "next/navigation";
import { InstallGuide } from "@/app/sites/InstallGuide";
import { db } from "@/db";
import { requireUser } from "@/lib/auth/current";
import { env } from "@/lib/env";
import { hasHumanPageviewSince } from "@/lib/human/seen";
import { getSite } from "@/lib/sites/repo";
import { snippetTag } from "@/lib/sites/snippet-tag";
import { InstallWait } from "../InstallWait";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function InstallPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const site = await getSite(db(), user.teamId, id);
  if (!site) notFound();

  const seen = await hasHumanPageviewSince(db(), site.id, new Date(0));
  const tag = snippetTag(env().APP_URL, site.publicKey);

  return (
    <main className="max-w-2xl space-y-4">
      <div>
        <h1 className="text-3xl font-semibold">Install</h1>
        <p className="mt-1 text-sm text-muted">{site.domain}</p>
      </div>
      <section className="rounded-2xl border border-line bg-white p-6 shadow-[var(--shadow-card)]">
        {seen ? (
          <InstallGuide domain={site.domain} tag={tag} />
        ) : (
          <InstallWait siteId={site.id} domain={site.domain} tag={tag} since={new Date().toISOString()} />
        )}
      </section>
    </main>
  );
}
