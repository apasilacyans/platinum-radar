// snippet/src/collect.ts
// Form fields: only name or id is read, never the value.
import type { Behaviour } from "./behaviour";
import type { Session } from "./session";
import { safe } from "./safe";
import type { EventType } from "./types";

// Inputs and contenteditable regions hold what the visitor typed.
const editable = (el: Element | null | undefined): boolean =>
  !!el && (!!el.closest("input,textarea,select") || (el as HTMLElement).isContentEditable);

function selector(el: Element): string {
  const parts: string[] = [];
  let cur: Element | null = el;
  while (cur && parts.length < 3 && cur.tagName !== "BODY") {
    let part = cur.tagName.toLowerCase();
    if (cur.id) {
      parts.unshift(`${part}#${cur.id}`);
      break;
    }
    const cls = (cur.getAttribute("class") ?? "").trim().split(/\s+/)[0];
    if (cls) part += `.${cls}`;
    parts.unshift(part);
    cur = cur.parentElement;
  }
  return parts.join(">").slice(0, 120);
}

export function startCollecting(w: Window, session: Session, behaviour: Behaviour): void {
  const d = w.document;
  const now = Date.now;
  const start = now();
  const on = <E extends Event>(target: EventTarget, type: string, fn: (e: E) => void, opt: boolean | AddEventListenerOptions = true) =>
    target.addEventListener(type, safe(fn) as EventListener, opt);
  const passive = { passive: true };
  // null when the selection may hold typed text (inputs report their value here).
  const selection = (): string | null => {
    const s = w.getSelection();
    return editable(d.activeElement) || editable(s?.anchorNode?.parentElement) ? null : String(s ?? "");
  };
  const push = (type: EventType, data: Record<string, unknown> = {}) =>
    session.push({ type, t: now(), path: w.location.pathname + w.location.search, data });
  const update = () => session.updateBehaviour(behaviour.score(), { ...behaviour.signals() });

  push("pageview", { title: d.title.slice(0, 200), referrer: d.referrer.slice(0, 500) });

  const milestones: number[] = [];
  const timeline: [number, number][] = [];
  let lastSample = 0;
  on(
    w,
    "scroll",
    (e) => {
      const y = Math.round(w.scrollY);
      const t = now();
      behaviour.scroll(y, e.isTrusted, t);
      if (t - lastSample >= 250 && timeline.length < 400) {
        timeline.push([t - start, y]);
        lastSample = t;
      }
      const max = d.documentElement.scrollHeight - w.innerHeight;
      const pct = max <= 0 ? 100 : Math.round((y / max) * 100);
      for (const m of [25, 50, 75, 100]) {
        if (pct >= m && !milestones.includes(m)) {
          milestones.push(m);
          push("scroll", { depth: m });
        }
      }
      update();
    },
    passive,
  );

  // Touch taps fire pointerdown without pointermove; count them as pointer input.
  on(w, "pointerdown", () => behaviour.move(now()), passive);

  let points = 0;
  let distance = 0;
  let firstX = 0;
  let firstY = 0;
  let lastX: number | null = null;
  let lastY = 0;
  on<PointerEvent>(
    w,
    "pointermove",
    (e) => {
      behaviour.move(now());
      if (lastX === null) {
        firstX = e.clientX;
        firstY = e.clientY;
      } else distance += Math.hypot(e.clientX - lastX, e.clientY - lastY);
      lastX = e.clientX;
      lastY = e.clientY;
      points++;
    },
    passive,
  );

  on<MouseEvent>(d, "click", (e) => {
    const el = e.target;
    if (!(el instanceof Element)) return;
    const x = e.clientX;
    const y = e.clientY;
    behaviour.click({ t: now(), x, y, rect: el.getBoundingClientRect(), trusted: e.isTrusted });
    push("click", {
      tag: el.tagName.toLowerCase(),
      text: editable(el) ? null : (el.textContent ?? "").trim().slice(0, 40),
      href: el.closest("a")?.href ?? null,
      selector: selector(el),
      x: Math.round(x),
      y: Math.round(y),
    });
    update();
  });

  const gaps: number[] = [];
  let lastKeyAt = 0;
  on(d, "keydown", (e) => {
    const t = now();
    behaviour.key(t, e.isTrusted);
    if (lastKeyAt && gaps.length < 200) gaps.push(t - lastKeyAt);
    lastKeyAt = t;
    update();
  });

  on(d, "focusin", (e) => {
    const el = e.target;
    if (el instanceof Element && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) {
      const f = el as HTMLInputElement;
      push("form", { action: "focus", field: f.name || f.id || f.type });
    }
  });
  on(d, "submit", (e) => {
    const f = e.target as HTMLFormElement;
    push("form", { action: "submit", form: f.id || f.getAttribute("action") || null });
  });

  on(d, "copy", () => {
    const text = selection();
    if (text !== null) push("copy", { text: text.slice(0, 500) });
  });
  let selectTimer: number | undefined;
  on(d, "selectionchange", () => {
    w.clearTimeout(selectTimer);
    selectTimer = w.setTimeout(
      safe(() => {
        const text = selection()?.trim();
        if (text && text.length >= 3) push("select", { text: text.slice(0, 500) });
      }),
      500,
    );
  });

  let visibleMs = 0;
  let visibleSince = d.visibilityState === "visible" ? start : 0;
  on(d, "visibilitychange", () => {
    const t = now();
    if (d.visibilityState === "visible") visibleSince = t;
    else if (visibleSince) {
      visibleMs += t - visibleSince;
      visibleSince = 0;
    }
    push("visibility", { state: d.visibilityState });
    session.flush();
  });
  const focus = (e: Event) => push("focus", { focused: e.type === "focus" });
  on(w, "focus", focus, false);
  on(w, "blur", focus, false);

  on(
    w,
    "pagehide",
    () => {
      const t = now();
      if (visibleSince) visibleMs += t - visibleSince;
      const straight = lastX === null || distance === 0 ? null : Math.round((Math.hypot(lastX - firstX, lastY - firstY) / distance) * 100) / 100;
      push("pointer", { points, distance: Math.round(distance), straightness: straight });
      push("keys", { gaps });
      push("leave", { timeOnPageMs: t - start, visibleMs, scrollTimeline: timeline });
      session.end();
    },
    false,
  );

  w.setInterval(safe(session.flush), 5000);
}
