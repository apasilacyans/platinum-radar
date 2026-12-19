// src/components/dashboard/RankBars.tsx
// A ranked list that shows about six rows, then scrolls. Labels stay on one line.

export function RankBars({
  title,
  rows,
  empty,
  format = (n: number) => String(n),
  color = "#06B6D4",
  icon,
}: {
  title: string;
  rows: { label: string; value: number }[];
  empty: string | null;
  format?: (n: number) => string;
  color?: string;
  icon?: React.ReactNode;
}) {
  const max = Math.max(1, ...rows.map((row) => row.value));
  return (
    <div>
      <h3 className="mb-4 flex items-center gap-2 font-display text-base font-semibold tracking-tight text-ink">
        {icon}
        {title}
      </h3>
      {rows.length === 0 ? (
        empty ? <p className="text-sm text-muted">{empty}</p> : null
      ) : (
        <ul data-scroll="list" className="max-h-56 space-y-3 overflow-y-auto pr-1">
          {rows.map((row) => (
            <li key={row.label}>
              <div className="mb-1.5 flex items-baseline justify-between gap-4 text-sm">
                <span className="min-w-0 flex-1 truncate" title={row.label}>
                  {row.label}
                </span>
                <span className="shrink-0 font-medium tabular-nums text-ink">{format(row.value)}</span>
              </div>
          <div
            className="h-1.5 overflow-hidden rounded-full bg-[#F1F5F9]"
          >
            <div
              className="h-full rounded-full"
              style={{
                width: `${row.value === 0 ? 0 : Math.max(6, (row.value / max) * 100)}%`,
                backgroundColor: color,
              }}
            />
          </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
