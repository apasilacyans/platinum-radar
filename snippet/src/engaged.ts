// snippet/src/engaged.ts
// Visible time only, floored to whole seconds, hard-capped at 30 minutes.

export function createEngagedTimer(now: () => number): { show(): void; hide(): void; seconds(): number } {
  let accumulated = 0;
  let visibleSince: number | null = null;
  return {
    show() {
      if (visibleSince === null) visibleSince = now();
    },
    hide() {
      if (visibleSince === null) return;
      accumulated += now() - visibleSince;
      visibleSince = null;
    },
    seconds() {
      const ms = accumulated + (visibleSince === null ? 0 : now() - visibleSince);
      return Math.min(1800, Math.max(0, Math.floor(ms / 1000)));
    },
  };
}
