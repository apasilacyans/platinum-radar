// src/components/dashboard/Chrome.tsx
import Link from "next/link";
import { Suspense } from "react";
import { SectionNav } from "./SectionNav";
import { SiteMenu, type SiteChoice } from "./SiteMenu";

// One shell for the owner and for a share viewer. The footer is the account row.
export function Chrome({
  children,
  footer,
  brandHref,
  sites,
}: {
  children: React.ReactNode;
  footer: React.ReactNode;
  brandHref?: string;
  sites?: SiteChoice[];
}) {
  const mark = (
    <span className="inline-block">
      <img src="/platinum-logo.png?v=2" alt="" className="h-6 w-auto" />
      <span className="mt-0.5 block pl-[19.5%] font-display text-[13px] font-semibold leading-none tracking-tight text-[#16324F]">
        Radar
      </span>
    </span>
  );
  const brandClass = "block";
  return (
    <div className="flex min-h-screen bg-surface">
      <aside className="sticky top-0 flex h-screen w-60 shrink-0 flex-col border-r border-line bg-white px-4 py-6">
        {brandHref ? (
          <Link href={brandHref} aria-label="Platinum Radar" className={brandClass}>
            {mark}
          </Link>
        ) : (
          <div className={brandClass} aria-label="Platinum Radar">
            {mark}
          </div>
        )}
        <Suspense fallback={<div className="mt-8 h-40" />}>
          {sites ? <SiteMenu sites={sites} /> : null}
          <SectionNav />
        </Suspense>
        <div className="mt-auto px-2 text-sm text-muted">{footer}</div>
      </aside>
      <div className="min-w-0 flex-1 px-6 py-8 md:px-10">{children}</div>
    </div>
  );
}
