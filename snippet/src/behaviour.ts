// snippet/src/behaviour.ts
export type ClickInput = {
  t: number;
  x: number;
  y: number;
  rect: { left: number; top: number; width: number; height: number };
  trusted: boolean;
};

export type BehaviourSignals = {
  clickWithoutPointer: boolean;
  centreClicks: number;
  untrusted: boolean;
  uniformScroll: boolean;
  fastKeys: boolean;
};

export type Behaviour = {
  move(t: number): void;
  click(c: ClickInput): void;
  scroll(y: number, trusted: boolean, t?: number): void;
  key(t: number, trusted: boolean): void;
  signals(): BehaviourSignals;
  score(): number;
};

export function createBehaviour(): Behaviour {
  // Humans click via the keyboard and scroll in fixed steps with arrow keys,
  // PageDown or notched wheels; only pointer-less, key-less input is suspect.
  let lastInput = -Infinity;
  let moved = false;
  let clickWithoutPointer = false;
  let centreClicks = 0;
  let untrusted = false;
  let lastY: number | null = null;
  let lastDelta = -1;
  let sameDeltas = 0;
  let uniformScroll = false;
  let lastKey = -Infinity;
  let fastRun = 0;
  let fastKeys = false;

  const signals = (): BehaviourSignals => ({ clickWithoutPointer, centreClicks, untrusted, uniformScroll, fastKeys });

  return {
    move(t) {
      lastInput = t;
      moved = true;
    },
    // Host pages call el.click() themselves, so only trusted clicks say anything about pointers.
    click(c) {
      if (!c.trusted) {
        untrusted = true;
        return;
      }
      if (c.t - lastInput > 2000) clickWithoutPointer = true;
      const cx = c.rect.left + c.rect.width / 2;
      const cy = c.rect.top + c.rect.height / 2;
      if (Math.abs(c.x - cx) <= 1 && Math.abs(c.y - cy) <= 1) centreClicks++;
    },
    // Pages dispatch synthetic scroll events for lazy loading, so scroll never sets `untrusted`.
    scroll(y, _trusted, t = Date.now()) {
      if (lastY !== null && y !== lastY) {
        const delta = Math.abs(y - lastY);
        sameDeltas = delta === lastDelta ? sameDeltas + 1 : 1;
        lastDelta = delta;
        if (sameDeltas >= 3 && !moved && t - lastKey >= 1000) uniformScroll = true;
      }
      lastY = y;
    },
    key(t, trusted) {
      if (!trusted) untrusted = true;
      fastRun = t - lastKey < 15 ? fastRun + 1 : 0;
      lastKey = lastInput = t;
      if (fastRun >= 4) fastKeys = true;
    },
    signals,
    score() {
      const s = signals();
      // Screen readers click at the exact centre with no pointer or key, so with +25 for a
      // pointer-less click and one +25 static signal, two centre clicks must stay below 70.
      // Centre clicks therefore count only from the third, and only with no pointer movement.
      return (s.clickWithoutPointer ? 25 : 0) + (s.centreClicks >= 3 && !moved ? 20 : 0) + (s.untrusted ? 30 : 0) + (s.uniformScroll ? 15 : 0) + (s.fastKeys ? 25 : 0);
    },
  };
}
