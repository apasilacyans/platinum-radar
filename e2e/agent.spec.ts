// e2e/agent.spec.ts
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";

let pool: Pool;
test.beforeAll(() => {
  pool = new Pool({ connectionString: process.env.E2E_DATABASE_URL });
});
test.afterAll(() => pool.end());

const state = () => JSON.parse(readFileSync("e2e/.state.json", "utf8")) as { siteId: string; publicKey: string };

test("a headless browser is stored as one likely browser agent session", async ({ page }) => {
  const { siteId } = state();
  await page.goto("http://localhost:4100/");
  await page.waitForFunction(() => (window as unknown as { __platinumRadar?: boolean }).__platinumRadar === true);
  await page.waitForTimeout(1000);
  await page.mouse.wheel(0, 1500);
  await page.waitForTimeout(400);
  await page.mouse.wheel(0, 1500);
  await page.waitForTimeout(400);
  await page.click("#pricing");

  await page.fill("#email", "secret@mail.com");
  await page.focus("#email");
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("ControlOrMeta+C");
  await page.waitForTimeout(700);
  await page.click("#note");
  await page.keyboard.type("typed-private-note");
  await page.click("#note");
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("ControlOrMeta+C");
  await page.waitForTimeout(700);
  await page.goto("about:blank");

  await expect
    .poll(async () => (await pool.query("SELECT DISTINCT type FROM agent_events WHERE site_id = $1", [siteId])).rows.map((r) => r.type), { timeout: 15_000 })
    .toEqual(expect.arrayContaining(["pageview", "scroll", "click", "leave"]));

  const labels = await pool.query("SELECT DISTINCT category, verification FROM agent_events WHERE site_id = $1", [siteId]);
  expect(labels.rows).toEqual([{ category: "browser_agent", verification: "likely" }]);

  const pageviews = await pool.query("SELECT count(*)::int AS n FROM agent_events WHERE site_id = $1 AND type = 'pageview'", [siteId]);
  expect(pageviews.rows[0].n).toBe(1);

  // A headless session may insert a human row, then delete it when its score crosses
  // the threshold. Wait for that delete: the count must end at 0.
  await expect
    .poll(async () => (await pool.query("SELECT count(*)::int AS n FROM human_pageviews WHERE site_id = $1", [siteId])).rows[0].n, { timeout: 15_000 })
    .toBe(0);

  const first = await pool.query("SELECT raw FROM agent_events WHERE site_id = $1 AND raw ? 'fingerprint'", [siteId]);
  expect(first.rows.length).toBe(1);

  const noteClicks = await pool.query("SELECT raw FROM agent_events WHERE site_id = $1 AND type = 'click' AND raw->'data'->>'selector' = 'div#note'", [siteId]);
  expect(noteClicks.rows.length).toBeGreaterThan(0);
  const leaks = await pool.query(
    "SELECT type, raw FROM agent_events WHERE site_id = $1 AND (raw::text LIKE '%secret@mail.com%' OR raw::text LIKE '%typed-private-note%')",
    [siteId],
  );
  expect(leaks.rows).toEqual([]);
});
