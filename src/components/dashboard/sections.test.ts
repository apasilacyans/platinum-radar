// src/components/dashboard/sections.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { homeSitePath, ownerSections, shareSections, switchedSiteHref } from "./sections";

test("the owner sidebar has Install and a share viewer does not", () => {
  assert.deepEqual(
    ownerSections.map((s) => s.label),
    ["Overview", "Agents", "Pages", "Visits", "Interests", "Install"],
  );
  assert.equal(ownerSections.at(-1)?.path, "/install");
  assert.deepEqual(
    shareSections.map((s) => s.label),
    ["Overview", "Agents", "Pages", "Visits", "Interests"],
  );
});

test("switching sites keeps the section and the query", () => {
  assert.equal(
    switchedSiteHref("/sites/aaa/agents", "from=2026-12-01&to=2026-12-04", "bbb"),
    "/sites/bbb/agents?from=2026-12-01&to=2026-12-04",
  );
  assert.equal(switchedSiteHref("/sites/aaa/agents/GPTBot", "", "bbb"), "/sites/bbb/agents");
  assert.equal(switchedSiteHref("/sites/aaa/install", "from=2026-12-01", "bbb"), "/sites/bbb/install?from=2026-12-01");
  assert.equal(switchedSiteHref("/sites/aaa", "", "bbb"), "/sites/bbb");
  assert.equal(switchedSiteHref("/sites/new", "", "bbb"), "/sites/bbb");
});

test("the sites index opens the first site, or the add form when there are none", () => {
  assert.equal(homeSitePath([]), "/sites/new");
  assert.equal(homeSitePath([{ id: "abc" }]), "/sites/abc");
});
