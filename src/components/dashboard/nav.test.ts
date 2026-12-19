// src/components/dashboard/nav.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { navLinks } from "./Nav";

test("owner links keep the query and share links have no install route", () => {
  const query = { from: "2026-12-01", to: "2026-12-04", agent: null, category: null, verification: null, visit: null };
  const owner = navLinks("/sites/abc", query);
  assert.equal(owner[0].href, "/sites/abc?from=2026-12-01&to=2026-12-04");
  assert.deepEqual(
    owner.map((l) => l.label),
    ["Overview", "Agents", "Pages", "Visits", "Interests", "Install"],
  );
  assert.equal(owner.at(-1)?.href, "/sites/abc/install?from=2026-12-01&to=2026-12-04");
  const share = navLinks("/s/tok", query);
  assert.equal(share[1].href, "/s/tok/agents?from=2026-12-01&to=2026-12-04");
  assert.equal(
    share.some((l) => l.label === "Install"),
    false,
  );
});
