// src/lib/dashboard/shares.ts
// Whole-number percentages that add to exactly 100 (largest remainder / Hamilton method).

// Each entry gets floor(count / total * 100); the points left over go one each to the entries
// with the largest fractional parts, earlier index first on a tie. Order matches the input.
// A zero total gives all zeros. Integer arithmetic keeps the fractional parts exact.
export function sharePercents(counts: number[]): number[] {
  const total = counts.reduce((sum, c) => sum + c, 0);
  if (total === 0) return counts.map(() => 0);

  const percents = counts.map((c) => Math.floor((c * 100) / total));
  let leftover = 100 - percents.reduce((sum, p) => sum + p, 0);

  const byRemainder = counts
    .map((c, index) => ({ index, remainder: (c * 100) % total }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const { index } of byRemainder) {
    if (leftover <= 0) break;
    percents[index] += 1;
    leftover -= 1;
  }
  return percents;
}
