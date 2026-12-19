// src/components/dashboard/SiteMenu.tsx
"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { switchedSiteHref } from "./sections";

export type SiteChoice = { id: string; domain: string };

// The owner switches sites from the sidebar. A share viewer never receives this list.
export function SiteMenu({ sites }: { sites: SiteChoice[] }) {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const id = pathname.match(/^\/sites\/([^/]+)/)?.[1];
  const current = sites.find((site) => site.id === id);

  return (
    <details className="relative z-20 mt-6">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-sm font-medium text-ink [&::-webkit-details-marker]:hidden">
        <span className="truncate">{current?.domain ?? "Add new site"}</span>
        <span aria-hidden="true" className="text-muted">
          ▾
        </span>
      </summary>
      <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-lg border border-line bg-white shadow-[var(--shadow-card)]">
        {sites.map((site) => (
          <Link
            key={site.id}
            href={switchedSiteHref(pathname, search, site.id)}
            aria-current={site.id === current?.id ? "true" : undefined}
            className={
              site.id === current?.id
                ? "block truncate bg-[#F1F5F9] px-3 py-2 text-sm font-medium text-ink"
                : "block truncate px-3 py-2 text-sm text-ink hover:bg-surface"
            }
          >
            {site.domain}
          </Link>
        ))}
        <Link href="/sites/new" className="block border-t border-line px-3 py-2 text-sm text-muted hover:bg-surface hover:text-ink">
          Add new site
        </Link>
      </div>
    </details>
  );
}
