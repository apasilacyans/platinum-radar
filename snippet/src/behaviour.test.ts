// snippet/src/behaviour.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { createBehaviour } from "./behaviour";
import { createSession } from "./session";

const rect = { left: 100, top: 100, width: 50, height: 20 };

test("a click without pointer movement in the last 2 seconds adds 25", () => {
  const b = createBehaviour();
  b.move(0);
  b.click({ t: 3000, x: 110, y: 105, rect, trusted: true });
  assert.equal(b.signals().clickWithoutPointer, true);
  assert.equal(b.score(), 25);
});

test("a Playwright-style session (pointer moves to the exact centre, then clicks, twice) adds 20", () => {
  const b = createBehaviour();
  b.move(1000);
  b.click({ t: 1010, x: 125, y: 110, rect, trusted: true });
  assert.equal(b.score(), 0);
  b.move(5000);
  b.click({ t: 5010, x: 125.5, y: 109.5, rect, trusted: true });
  assert.equal(b.signals().clickWithoutPointer, false);
  assert.equal(b.score(), 20);
});

test("centre clicks count only with pointer input in the 2 seconds before", () => {
  const b = createBehaviour();
  b.move(0);
  for (const t of [3000, 6000, 9000]) b.click({ t, x: 125, y: 110, rect, trusted: true });
  assert.equal(b.signals().centreClicks, 0);
  assert.equal(b.score(), 25, "only the pointer-less click signal");
});

for (const clicks of [2, 3, 10]) {
  test(`a screen-reader session (${clicks} centre clicks, no pointer input) with one +25 static signal stays human`, () => {
    const b = createBehaviour();
    b.key(0, true);
    for (let i = 0; i < clicks; i++) b.click({ t: 5000 + i * 3000, x: 125, y: 110, rect, trusted: true });
    assert.ok(b.score() + 25 < 70, `score ${b.score() + 25}`);
    assert.equal(watchWithStatic(25, b), "watching");
  });
}

test("untrusted clicks and keys add 30", () => {
  const click = createBehaviour();
  click.click({ t: 100, x: 0, y: 0, rect, trusted: false });
  assert.equal(click.score(), 30);
  const key = createBehaviour();
  key.key(100, false);
  assert.equal(key.score(), 30);
});

test("an untrusted scroll adds nothing (pages dispatch them for lazy loading)", () => {
  const b = createBehaviour();
  b.scroll(100, false);
  assert.equal(b.signals().untrusted, false);
  assert.equal(b.score(), 0);
});

test("untrusted clicks never count as pointer-less or centre clicks", () => {
  const b = createBehaviour();
  for (const t of [3000, 3100, 3200]) b.click({ t, x: 125, y: 110, rect, trusted: false });
  assert.deepEqual(b.signals(), { clickWithoutPointer: false, centreClicks: 0, untrusted: true, uniformScroll: false, fastKeys: false });
});

function watchWithStatic(staticScore: number, b: ReturnType<typeof createBehaviour>) {
  const session = createSession({
    config: { endpoint: "https://radar.test/api/collect", threshold: 70, aiReferrals: false, humanAnalytics: false },
    key: "pk_test",
    staticScore,
    agentHint: null,
    fingerprint: () => ({}),
    signals: {},
    aiSource: null,
    landingPath: "/",
    send: () => {},
    setTimer: () => {},
    human: null,
  });
  session.updateBehaviour(b.score(), { ...b.signals() });
  return session.state();
}

test("a human on a page whose script calls el.click() and dispatches a synthetic scroll stays human", () => {
  const b = createBehaviour();
  b.click({ t: 500, x: 0, y: 0, rect, trusted: false });
  b.scroll(0, false, 600);
  b.scroll(0, false, 700);
  assert.ok(b.score() + 25 < 70, `score ${b.score() + 25}`);
  assert.equal(watchWithStatic(25, b), "watching");
});

test("a screen-reader user clicking twice at the exact centre with no pointer or key stays human", () => {
  const b = createBehaviour();
  b.click({ t: 5000, x: 125, y: 110, rect, trusted: true });
  b.click({ t: 9000, x: 125, y: 110, rect, trusted: true });
  assert.ok(b.score() + 25 < 70, `score ${b.score() + 25}`);
  assert.equal(watchWithStatic(25, b), "watching");
});

test("three identical scroll jumps add 15", () => {
  const b = createBehaviour();
  for (const y of [0, 500, 1000, 1500]) b.scroll(y, true);
  assert.equal(b.signals().uniformScroll, true);
  assert.equal(b.score(), 15);
});

test("a keyboard-activated click right after a keydown is not a click without pointer", () => {
  const b = createBehaviour();
  b.key(1000, true);
  b.click({ t: 1500, x: 110, y: 105, rect, trusted: true });
  assert.equal(b.signals().clickWithoutPointer, false);
  assert.equal(b.score(), 0);
});

test("a click 3 seconds after the last input still counts as without pointer", () => {
  const b = createBehaviour();
  b.move(0);
  b.key(1000, true);
  b.click({ t: 4000, x: 110, y: 105, rect, trusted: true });
  assert.equal(b.signals().clickWithoutPointer, true);
});

test("uniform scroll after any pointer movement is human", () => {
  const b = createBehaviour();
  b.move(0);
  for (const [i, y] of [0, 500, 1000, 1500].entries()) b.scroll(y, true, 60000 + i * 100);
  assert.equal(b.signals().uniformScroll, false);
  assert.equal(b.score(), 0);
});

test("uniform scroll within a second of a key press is human", () => {
  const b = createBehaviour();
  b.key(5000, true);
  for (const [i, y] of [0, 40, 80, 120].entries()) b.scroll(y, true, 5100 + i * 200);
  assert.equal(b.signals().uniformScroll, false);
});

test("uniform scroll with no pointer and no recent key is flagged", () => {
  const b = createBehaviour();
  b.key(1000, true);
  for (const [i, y] of [0, 500, 1000, 1500].entries()) b.scroll(y, true, 5000 + i * 100);
  assert.equal(b.signals().uniformScroll, true);
  assert.equal(b.score(), 15);
});

test("five keystrokes under 15 ms apart add 25", () => {
  const b = createBehaviour();
  for (const t of [0, 10, 20, 30, 40]) b.key(t, true);
  assert.equal(b.score(), 25);
  const human = createBehaviour();
  for (const t of [0, 120, 260, 380, 520]) human.key(t, true);
  assert.equal(human.score(), 0);
});
