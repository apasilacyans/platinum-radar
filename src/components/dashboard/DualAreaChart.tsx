// src/components/dashboard/DualAreaChart.tsx
// People are columns on the left scale. Agents are a line on the right scale.
// The plot starts at the left edge and stretches with the card. Ticks are even steps, not just 0 and the peak.
"use client";

import { useState } from "react";
import { shortDay, showDayLabel } from "./day-label";

type Day = { day: string; humans: number; agents: number };

function countWord(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

// Even steps, with a little headroom so a peak is not the only label on the axis.
function niceScale(max: number): { max: number; ticks: number[] } {
  const safe = Math.max(1, max);
  const rough = safe / 4;
  const pow = 10 ** Math.floor(Math.log10(rough));
  const err = rough / pow;
  const step = Math.max(1, err <= 1.5 ? pow : err <= 3 ? 2 * pow : err <= 7 ? 5 * pow : 10 * pow);
  let top = Math.ceil(safe / step) * step;
  if (top / step < 3) top = step * 3;
  const ticks: number[] = [];
  for (let value = 0; value <= top + 1e-6; value += step) ticks.push(Math.round(value));
  return { max: top, ticks };
}

function barBox(count: number): { width: number; gap: number } {
  const gap = count > 16 ? 0.35 : 0.9;
  return { gap, width: (100 - gap * (count - 1)) / Math.max(count, 1) };
}

function barLeft(index: number, count: number): number {
  const { width, gap } = barBox(count);
  return index * (width + gap);
}

function barCenter(index: number, count: number): number {
  return barLeft(index, count) + barBox(count).width / 2;
}

// 0 is the top of the plot, 100 is the baseline. Inset keeps the end labels inside the chart.
const INSET = 6;

function yOf(value: number, max: number): number {
  return INSET + (1 - value / max) * (100 - INSET * 2);
}

function linePath(points: [number, number][]): string {
  return points.map((point, index) => `${index === 0 ? "M" : "L"}${point[0].toFixed(2)} ${point[1].toFixed(2)}`).join(" ");
}

// Change against the previous day in this chart. The first day has nothing beside it.
function dayChange(now: number, before: number | null): { text: string; tone: "up" | "down" | "flat" } | null {
  if (before == null || (before === 0 && now === 0)) return null;
  if (before === 0) return { text: "▲ New", tone: "up" };
  const pct = Math.round(((now - before) / before) * 100);
  if (pct === 0) return { text: "0% vs previous day", tone: "flat" };
  const up = pct > 0;
  return { text: `${up ? "▲" : "▼"} ${Math.abs(pct)}% vs previous day`, tone: up ? "up" : "down" };
}

export function DualBarChart({ days }: { days: Day[] }) {
  const [hover, setHover] = useState<number | null>(null);
  if (days.length === 0) return null;

  const peopleScale = niceScale(Math.max(...days.map((day) => day.humans)));
  const agentScale = niceScale(Math.max(...days.map((day) => day.agents)));
  const { width } = barBox(days.length);
  const agents = days.map((day, index) => [barCenter(index, days.length), yOf(day.agents, agentScale.max)] as [number, number]);
  const active = hover == null ? null : days[hover];
  const change = active == null || hover == null ? null : dayChange(active.humans, hover === 0 ? null : days[hover - 1].humans);
  const tipLeft = hover == null ? 0 : Math.min(82, Math.max(18, barCenter(hover, days.length)));
  const tipTop = hover == null ? 0 : yOf(days[hover].humans, peopleScale.max);
  const tipAbove = tipTop > 36;

  function nearest(event: React.MouseEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const svgX = ((event.clientX - rect.left) / rect.width) * 100;
    let best = 0;
    let bestDist = Infinity;
    days.forEach((_, index) => {
      const dist = Math.abs(barCenter(index, days.length) - svgX);
      if (dist < bestDist) {
        best = index;
        bestDist = dist;
      }
    });
    setHover(best);
  }

  return (
    <div>
      <div className="flex items-stretch gap-2">
        <div className="relative h-64 w-9 shrink-0">
          {peopleScale.ticks.map((tick) => (
            <span
              key={tick}
              data-tick="people"
              data-scale={tick === peopleScale.max ? "people" : undefined}
              className="absolute right-0 -translate-y-1/2 text-[11px] leading-none tabular-nums text-[#0891B2]"
              style={{ top: `${yOf(tick, peopleScale.max)}%` }}
            >
              {tick}
            </span>
          ))}
        </div>
        <div className="relative h-64 min-w-0 flex-1">
          <svg
            data-chart="pageviews"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="h-full w-full"
            role="img"
            aria-label="Page views by day. People use the left scale. Agents use the right scale."
            onMouseMove={nearest}
            onMouseLeave={() => setHover(null)}
          >
            <title>
              {days
                .map(
                  (day) =>
                    `${shortDay(day.day)}: ${countWord(day.humans, "person", "people")}, ${countWord(day.agents, "agent", "agents")}`,
                )
                .join(". ")}
            </title>
            {peopleScale.ticks.map((tick) => (
              <line
                key={tick}
                x1="0"
                y1={yOf(tick, peopleScale.max)}
                x2="100"
                y2={yOf(tick, peopleScale.max)}
                stroke={tick === 0 ? "#E5E7EB" : "#F1F5F9"}
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {days.map((day, index) => {
              const baseline = yOf(0, peopleScale.max);
              const barH = day.humans === 0 ? 0.7 : Math.max(baseline - yOf(day.humans, peopleScale.max), 0.7);
              return (
                <rect
                  key={day.day}
                  data-series="people"
                  data-origin={index === 0 ? "left" : undefined}
                  x={barLeft(index, days.length)}
                  y={baseline - barH}
                  width={width}
                  height={barH}
                  fill={hover === index ? "#0891B2" : "#06B6D4"}
                />
              );
            })}
            <path
              data-series="agents"
              d={linePath(agents)}
              fill="none"
              stroke="#8B5CF6"
              strokeWidth="2"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
            {hover != null ? (
              <line
                x1={barCenter(hover, days.length)}
                y1={yOf(peopleScale.max, peopleScale.max)}
                x2={barCenter(hover, days.length)}
                y2={yOf(0, peopleScale.max)}
                stroke="#0891B2"
                strokeDasharray="3 4"
                strokeOpacity="0.45"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
          </svg>
          <div className="pointer-events-none absolute inset-0">
            {days.map((day, index) =>
              day.agents > 0 ? (
                <span
                  key={day.day}
                  className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-violet-500"
                  style={{ left: `${barCenter(index, days.length)}%`, top: `${yOf(day.agents, agentScale.max)}%` }}
                />
              ) : null,
            )}
          </div>
          {active != null && hover != null ? (
            <div
              className="pointer-events-none absolute z-10 w-52 -translate-x-1/2 rounded-xl border border-[#E5E7EB] bg-white px-3 py-2.5 shadow-[0_8px_24px_rgba(15,23,42,0.12)]"
              style={{
                left: `${tipLeft}%`,
                top: `${tipTop}%`,
                transform: `translate(-50%, ${tipAbove ? "calc(-100% - 12px)" : "12px"})`,
              }}
            >
              <p className="text-sm font-semibold text-ink">{shortDay(active.day)}</p>
              <div className="mt-2 space-y-1.5 text-sm">
                <p className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-sm bg-cyan" />
                  <span className="text-muted">People</span>
                  <span className="ml-auto font-semibold tabular-nums text-ink">{active.humans}</span>
                </p>
                <p className="flex items-center gap-2">
                  <span className="h-0.5 w-3 rounded-full bg-violet-500" />
                  <span className="text-muted">Agents</span>
                  <span className="ml-auto font-semibold tabular-nums text-ink">{active.agents}</span>
                </p>
              </div>
              {change ? (
                <p
                  className={`mt-2 text-xs font-semibold ${
                    change.tone === "up" ? "text-emerald-600" : change.tone === "down" ? "text-red-500" : "text-muted"
                  }`}
                >
                  {change.text}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
        <div className="relative h-64 w-6 shrink-0">
          {agentScale.ticks.map((tick) => (
            <span
              key={tick}
              data-tick="agents"
              data-scale={tick === agentScale.max ? "agents" : undefined}
              className="absolute left-0 -translate-y-1/2 text-[11px] leading-none tabular-nums text-[#8B5CF6]"
              style={{ top: `${yOf(tick, agentScale.max)}%` }}
            >
              {tick}
            </span>
          ))}
        </div>
      </div>
      <div className="mt-2 flex gap-2">
        <div className="w-9 shrink-0" />
        <div className="relative h-4 min-w-0 flex-1">
          {days.map((day, index) =>
            showDayLabel(index, days.length) ? (
              <span
                key={day.day}
                className={`absolute text-[11px] leading-none text-muted ${
                  index === 0 ? "" : index === days.length - 1 ? "-translate-x-full" : "-translate-x-1/2"
                }`}
                style={{ left: index === 0 ? 0 : index === days.length - 1 ? "100%" : `${barCenter(index, days.length)}%` }}
              >
                {shortDay(day.day)}
              </span>
            ) : null,
          )}
        </div>
        <div className="w-6 shrink-0" />
      </div>
    </div>
  );
}
