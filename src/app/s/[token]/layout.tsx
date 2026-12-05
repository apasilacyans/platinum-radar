// src/app/s/[token]/layout.tsx
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { db } from "@/db";
import { getSite } from "@/lib/sites/repo";
import { shareScope } from "./scope";

// The token is in the URL, so keep it out of search indexes and out of the Referer header.
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

// Read-only shell for a share link: no logout form, no site list, no install snippet, no share controls.
// Nav and RangeLinks need the page's query and active section, which a layout cannot see,
// so each page renders them with base `/s/${token}`.
export default async function ShareLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const scope = await shareScope(token);
  const site = await getSite(db(), scope.teamId, scope.siteId);
  if (!site) notFound();
  return (
    <div className="mx-auto max-w-5xl px-6 py-8">
      <header className="mb-8">
        <p className="text-lg font-semibold">Platinum Radar</p>
        <h1 className="mt-4 text-2xl font-semibold">{site.domain}</h1>
        <p className="mt-1 text-sm text-slate-600">Shared view, read only</p>
      </header>
      {children}
    </div>
  );
}
