// src/components/dashboard/Nav.tsx
import Link from "next/link";
import { dashboardHref, type DashboardQuery } from "@/lib/dashboard/range";

const SECTIONS = [
  { label: "Overview", path: "" },
  { label: "Agents", path: "/agents" },
  { label: "Pages", path: "/pages" },
  { label: "Visits", path: "/visits" },
  { label: "Interests", path: "/interests" },
] as const;

// Every link carries the current query so the range and filters survive a click.
// `base` is `/sites/<id>` for the owner and `/s/<token>` for a share viewer; neither has an install route.
export function navLinks(base: string, query: DashboardQuery): { label: string; href: string }[] {
  return SECTIONS.map((s) => ({ label: s.label, href: dashboardHref(`${base}${s.path}`, query) }));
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
