// src/lib/email/weekly.dbtest.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { dailyAgentStats } from "@/db/agent-stats";
import { aiReferrals, shareLinks, sites, users } from "@/db/schema";
import { freshTestDb, seedSite } from "@/test/db";
import { sendWeeklyReports } from "./weekly";

const NOW = new Date("2026-12-07T08:00:00Z");
const DAY = 86_400_000;

test("Monday mail lists this week against last week and creates a 14-day share link", async () => {
  const { db, pool } = await freshTestDb();
  try {
    const { team, site } = await seedSite(db);
    await db.insert(users).values({ teamId: team.id, email: "Owner@Example.com", passwordHash: "hash" });
    await db
      .update(sites)
      .set({ reportRecipients: ["extra@example.com", "owner@example.com"] })
      .where(eq(sites.id, site.id));
    await db.insert(dailyAgentStats).values([
      stat(team.id, site.id, "2026-12-06", "GPTBot", "verified", null, 3, 1),
      stat(team.id, site.id, "2026-12-06", "GPTBot", "verified", "/pricing", 3, 1),
      stat(team.id, site.id, "2026-12-01", "ClaudeBot", "spoofed", null, 2, 0),
      stat(team.id, site.id, "2026-11-25", "GPTBot", "verified", null, 4, 0),
    ]);
    await db.insert(aiReferrals).values({
      teamId: team.id,
      siteId: site.id,
      day: "2026-12-02",
      source: "chatgpt",
      landingPath: "/",
      count: 3,
    });
    const sent: { to: string[]; text: string }[] = [];
    await sendWeeklyReports(db, NOW, {
      appUrl: "https://radar.example",
      sender: async (mail) => {
        sent.push(mail);
      },
    });
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].to, ["owner@example.com", "extra@example.com"]);
    assert.match(sent[0].text, /Visits: 5 \(\+1 \(\+25%\) versus last week\)/);
    assert.match(sent[0].text, /New agents: ClaudeBot/);
    assert.match(sent[0].text, /Spoofed visits: 2/);
    assert.match(sent[0].text, /Robots violations: 1/);
    assert.match(sent[0].text, /\/pricing: 3/);
    assert.match(sent[0].text, /chatgpt: 3/);
    assert.match(sent[0].text, /https:\/\/radar\.example\/s\//);
    const links = await db.select().from(shareLinks);
    assert.equal(links.length, 1);
    assert.equal(links[0].expiresAt?.toISOString(), new Date(NOW.getTime() + 14 * DAY).toISOString());
  } finally {
    await pool.end();
  }
});

test("a failing site does not stop the next site, and no transport creates no link", async () => {
  const { db, pool } = await freshTestDb();
  try {
    const first = await seedSite(db, "first.example");
    const second = await seedSite(db, "second.example");
    await db.insert(users).values({ teamId: first.team.id, email: "a@example.com", passwordHash: "hash" });
    await db.insert(users).values({ teamId: second.team.id, email: "b@example.com", passwordHash: "hash" });
    const sent: string[] = [];
    await sendWeeklyReports(db, NOW, {
      appUrl: "https://radar.example",
      sender: async (mail) => {
        sent.push(mail.to[0]);
        if (mail.to[0] === "a@example.com") throw new Error("smtp down");
      },
    });
    assert.deepEqual(sent.sort(), ["a@example.com", "b@example.com"]);
    await sendWeeklyReports(db, NOW, { appUrl: "https://radar.example", sender: null });
    const links = await db.select().from(shareLinks);
    assert.equal(links.length, 2, "the skipped transport does not add a third link");
  } finally {
    await pool.end();
  }
});

function stat(
  teamId: string,
  siteId: string,
  day: string,
  agent: string,
  verification: string,
  path: string | null,
  visits: number,
  robotsViolations: number,
) {
  return {
    teamId,
    siteId,
    day,
    agent,
    category: "training_crawler",
    verification,
    path,
    events: visits,
    pageviews: visits,
    visits,
    robotsViolations,
    llmsHits: 0,
  };
}
