// src/components/dashboard/Nav.tsx
import Link from "next/link";
import { dashboardHref, type DashboardQuery } from "@/lib/dashboard/range";
import { ownerSections, shareSections } from "./sections";

// Every link carries the current query so the range and filters survive a click.
// `base` is `/sites/<id>` for the owner and `/s/<token>` for a share viewer.
// Install is owner-only: a share viewer must not see the snippet.
export function navLinks(base: string, query: DashboardQuery): { label: string; href: string }[] {
  const sections = base.startsWith("/s/") ? shareSections : ownerSections;
  return sections.map((s) => ({ label: s.label, href: dashboardHref(`${base}${s.path}`, query) }));
}

export function Nav({ base, query, active }: { base: string; query: DashboardQuery; active: string }) {
  return (
    <nav className="flex gap-4 border-b text-sm">
      {navLinks(base, query).map((l) => (
        <Link
          key={l.label}
          href={l.href}
          aria-current={l.label === active ? "page" : undefined}
          className={
            l.label === active
              ? "border-b-2 border-slate-900 pb-2 font-medium"
              : "pb-2 text-slate-600 hover:text-slate-900"
          }
        >
          {l.label}
        </Link>
      ))}
    </nav>
  );
}
