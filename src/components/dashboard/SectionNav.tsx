// src/components/dashboard/SectionNav.tsx
"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

import { Glyph, NAV_ICONS } from "./Icons";
import { ownerSections, shareSections } from "./sections";

const SITE = /^\/sites\/([0-9a-f-]{36})(?:\/|$)/i;
const SHARE = /^\/s\/([^/]+)/;

function active(pathname: string, base: string, path: string): boolean {
  const full = `${base}${path}`;
  if (path === "") return pathname === base;
  return pathname === full || pathname.startsWith(`${full}/`);
}

// The sidebar reads the current URL so a section click keeps the date range.
export function SectionNav() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const site = pathname.match(SITE);
  const share = pathname.match(SHARE);
  const base = site ? `/sites/${site[1]}` : share ? `/s/${share[1]}` : null;
  const sections = share ? shareSections : ownerSections;

  return (
    <nav className="mt-6 flex flex-col gap-1 text-sm">
      {base &&
        sections.map((section) => {
          const href = `${base}${section.path}${search ? `?${search}` : ""}`;
          const on = active(pathname, base, section.path);
          return (
            <Link key={section.label} href={href} aria-current={on ? "page" : undefined} className={itemClass(on)}>
              <Glyph name={NAV_ICONS[section.label]} className="h-4 w-4 shrink-0" />
              {section.label}
            </Link>
          );
        })}
    </nav>
  );
}

function itemClass(on: boolean): string {
  return on
    ? "flex items-center gap-2 rounded-lg bg-[#F1F5F9] px-3 py-2 font-medium text-ink"
    : "flex items-center gap-2 rounded-lg px-3 py-2 text-muted hover:bg-[#F8FAFC] hover:text-ink";
}
