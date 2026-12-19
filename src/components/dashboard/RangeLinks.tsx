// src/components/dashboard/RangeLinks.tsx
import Link from "next/link";
import { dashboardHref, type DashboardQuery } from "@/lib/dashboard/range";
import { lastDays } from "@/lib/human/queries";

const PRESETS = [7, 30, 90] as const;

// Presets are plain links. The custom range is a GET form to the same path, so it works without
// client JavaScript; the other filters travel along as hidden inputs. `visit` is left out on purpose:
// a visit id belongs to one range, so changing the range closes it.
export function RangeLinks({ pathname, query, now }: { pathname: string; query: DashboardQuery; now: Date }) {
  const today = lastDays(now, 1).to;
  const kept: [string, string | null][] = [
    ["agent", query.agent],
    ["category", query.category],
    ["verification", query.verification],
  ];
  return (
    <div className="flex flex-wrap items-center gap-4 text-sm">
      <div className="flex gap-2">
        {PRESETS.map((days) => {
          const range = lastDays(now, days);
          const active = range.from === query.from && range.to === query.to;
          return (
            <Link
              key={days}
              href={dashboardHref(pathname, { ...query, ...range, visit: null })}
              aria-current={active ? "true" : undefined}
              className={
                active
                  ? "rounded-full bg-ink px-3 py-1 text-white"
                  : "rounded-full bg-white px-3 py-1 text-muted ring-1 ring-line hover:text-ink"
              }
            >
              {days} days
            </Link>
          );
        })}
      </div>
      <form action={pathname} method="get" className="flex items-center gap-2">
        {kept.map(([name, value]) => (value === null ? null : <input key={name} type="hidden" name={name} value={value} />))}
        <label className="flex items-center gap-1">
          From
          <input type="date" name="from" defaultValue={query.from} max={today} required className="rounded-lg border border-line bg-white px-2 py-1" />
        </label>
        <label className="flex items-center gap-1">
          To
          <input type="date" name="to" defaultValue={query.to} max={today} required className="rounded-lg border border-line bg-white px-2 py-1" />
        </label>
        <button type="submit" className="rounded-full bg-ink px-3 py-1 text-white">
          Apply
        </button>
      </form>
    </div>
  );
}
