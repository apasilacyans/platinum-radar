// snippet/src/score.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { agentHint, scoreStatic } from "./score";
import type { StaticSignals } from "./types";

const human: StaticSignals = {
  webdriver: false,
  uaHeadless: false,
  automationGlobals: [],
  softwareRenderer: null,
  languagesEmpty: false,
  pluginsEmptyDesktop: false,
  automationWindow: false,
  notificationQuirk: false,
};

test("a recorded human session scores 0", () => {
  assert.equal(scoreStatic(human), 0);
});

test("a recorded headless Playwright session scores 100", () => {
  const playwright: StaticSignals = { ...human, webdriver: true, uaHeadless: true, automationGlobals: ["__playwright__binding__"], softwareRenderer: "ANGLE (Google, SwiftShader)", automationWindow: true };
  assert.equal(scoreStatic(playwright), 100);
});

test("each weight matches the spec", () => {
  assert.equal(scoreStatic({ ...human, webdriver: true }), 60);
  assert.equal(scoreStatic({ ...human, automationGlobals: ["cdc_x"] }), 50);
  assert.equal(scoreStatic({ ...human, softwareRenderer: "llvmpipe" }), 25);
  assert.equal(scoreStatic({ ...human, languagesEmpty: true }), 20);
  assert.equal(scoreStatic({ ...human, notificationQuirk: true }), 15);
  assert.equal(scoreStatic({ ...human, pluginsEmptyDesktop: true, automationWindow: true }), 20);
});

test("agentHint names the tool", () => {
  assert.equal(agentHint({ ...human, automationGlobals: ["__playwright__binding__"] }, ""), "Playwright");
  assert.equal(agentHint({ ...human, automationGlobals: ["$cdc_asdjflasutopfhvcZLmcfl_"] }, ""), "Selenium");
  assert.equal(agentHint(human, "Mozilla/5.0 HeadlessChrome/131"), "HeadlessChrome");
  assert.equal(agentHint(human, "Mozilla/5.0 Chrome/131"), null);
});
