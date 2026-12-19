// src/app/s/[token]/layout.tsx
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Chrome } from "@/components/dashboard/Chrome";
import { db } from "@/db";
import { getSite } from "@/lib/sites/repo";
import { shareScope } from "./scope";

// The token is in the URL, so keep it out of search indexes and out of the Referer header.
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

// Read-only shell for a share link: no logout form, no site list, no install snippet, no share controls.
// The section links read the URL, so they keep the current date range.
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
    <Chrome footer={<p>Shared view, read only · {site.domain}</p>}>
      <h1 className="mb-6 text-3xl font-semibold">{site.domain}</h1>
      {children}
    </Chrome>
  );
}
