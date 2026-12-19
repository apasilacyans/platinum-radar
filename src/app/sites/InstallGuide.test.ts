// src/app/sites/InstallGuide.test.ts
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import test from "node:test";
import { agentInstallPrompt, InstallGuide } from "./InstallGuide";

const tag = '<script async src="https://radar.platinum.ai/a.js" data-site="pk_test"></script>';

test("the install guide tells the owner to paste the tag and nothing else", () => {
  const html = renderToStaticMarkup(createElement(InstallGuide, { domain: "cyans.ai", tag }));
  assert.match(html, /data-site=&quot;pk_test&quot;/);
  assert.match(html, /cyans\.ai/);
  assert.match(html, /Paste this tag on every page/);
  assert.match(html, /&lt;\/body&gt;/);
  assert.match(html, /WordPress/);
  assert.doesNotMatch(html, /secret key/i);
  assert.doesNotMatch(html, /sk_/);
  assert.match(html, /Copy for your agent/);
});

test("the agent prompt contains the exact tag and where to put it", () => {
  const prompt = agentInstallPrompt("cyans.ai", tag);
  assert.match(prompt, /cyans\.ai/);
  assert.ok(prompt.includes(tag));
  assert.match(prompt, /before the closing <\/body> tag/);
  assert.match(prompt, /Do not add a second copy/);
  assert.doesNotMatch(prompt, /secret key/i);
});
