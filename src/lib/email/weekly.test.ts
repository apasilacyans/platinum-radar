// src/lib/email/weekly.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderWeeklyEmail, reportWindow, type WeeklyReport } from "./weekly";

test("the Monday report covers the seven days through yesterday", () => {
  assert.deepEqual(reportWindow(new Date("2026-12-07T08:00:00Z")), {
    from: "2026-11-30",
    to: "2026-12-06",
    prevFrom: "2026-11-23",
    prevTo: "2026-11-29",
  });
});

test("the letter shows the change, the lists, and the share link", () => {
  const report: WeeklyReport = {
    domain: "example.com",
    from: "2026-11-30",
    to: "2026-12-06",
    visits: 12,
    previousVisits: 10,
    agents: [{ agent: "GPTBot", visits: 9 }],
    newcomers: ["ClaudeBot"],
    spoofed: 2,
    pages: [{ path: "/pricing", pageviews: 4 }],
    robotsViolations: 1,
    referrals: [{ source: "chatgpt", count: 3 }],
    shareUrl: "https://radar.example/s/token",
  };
  const mail = renderWeeklyEmail(report);
  assert.equal(mail.subject, "example.com: 12 agent visits this week");
  assert.match(mail.text, /\+2 \(\+20%\) versus last week/);
  assert.match(mail.text, /GPTBot: 9/);
  assert.match(mail.text, /New agents: ClaudeBot/);
  assert.match(mail.text, /Spoofed visits: 2/);
  assert.match(mail.text, /Robots violations: 1/);
  assert.match(mail.text, /\/pricing: 4/);
  assert.match(mail.text, /chatgpt: 3/);
  assert.match(mail.text, /https:\/\/radar\.example\/s\/token/);
});
