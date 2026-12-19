// src/components/dashboard/day-label.ts

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function shortStamp(date: Date): string {
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}, ${hh}:${mm} UTC`;
}

export function shortDay(day: string): string {
  const [, month, date] = day.split("-").map(Number);
  return `${MONTHS[month - 1]} ${date}`;
}

// A week shows every date. Longer ranges keep the first, the last, and a few in between.
export function showDayLabel(index: number, count: number): boolean {
  if (count <= 10) return true;
  if (index === 0 || index === count - 1) return true;
  const step = count <= 16 ? 2 : count <= 35 ? 5 : 10;
  return index % step === 0;
}
