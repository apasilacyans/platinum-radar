// snippet/src/behaviour.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { createBehaviour } from "./behaviour";

const rect = { left: 100, top: 100, width: 50, height: 20 };

test("a click without pointer movement in the last 2 seconds adds 25", () => {
  const b = createBehaviour();
  b.move(0);
  b.click({ t: 3000, x: 110, y: 105, rect, trusted: true });
  assert.equal(b.signals().clickWithoutPointer, true);
  assert.equal(b.score(), 25);
});

test("two clicks dead centre add 20", () => {
  const b = createBehaviour();
  b.move(0);
  b.click({ t: 100, x: 125, y: 110, rect, trusted: true });
  assert.equal(b.score(), 0);
  b.click({ t: 200, x: 125.5, y: 110, rect, trusted: true });
  assert.equal(b.score(), 20);
});

test("untrusted events add 30", () => {
  const b = createBehaviour();
  b.scroll(100, false);
  assert.equal(b.score(), 30);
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
