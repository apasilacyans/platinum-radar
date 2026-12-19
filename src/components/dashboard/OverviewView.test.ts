// src/components/dashboard/OverviewView.test.ts
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import test from "node:test";
import type { Overview } from "@/lib/dashboard/overview";
import type { HumanPanel } from "@/lib/human/queries";
import { OverviewView } from "./OverviewView";

const overview: Overview = { days: [], agents: [], verification: [], newcomers: [], referrals: [] };

const unseen: HumanPanel = {
  summary: { uniques: 0, visits: 0, pageviews: 0, bounces: 0, engagedSeconds: 0 },
  previous: { uniques: 0, visits: 0, pageviews: 0, bounces: 0, engagedSeconds: 0 },
  days: [
    { day: "2026-12-09", humans: 0, agents: 0 },
    { day: "2026-12-10", humans: 8, agents: 1 },
  ],
  previousAgents: 0,
  pages: [],
  sources: [],
  countries: [],
  devices: [],
  seen: false,
};

test("the chart is grouped bars with two scales, and the lists scroll", () => {
  const html = renderToStaticMarkup(
    createElement(OverviewView, {
      base: "/sites/abc",
      query: { from: "2026-12-04", to: "2026-12-10", agent: null, category: null, verification: null, visit: null },
      now: new Date("2026-12-10T12:00:00Z"),
      overview,
      panel: {
        ...unseen,
        summary: { uniques: 9, visits: 10, pageviews: 69, bounces: 5, engagedSeconds: 170 },
        previous: { uniques: 4, visits: 5, pageviews: 20, bounces: 2, engagedSeconds: 40 },
        days: [
          { day: "2026-12-09", humans: 8, agents: 0 },
          { day: "2026-12-10", humans: 61, agents: 1 },
        ],
        previousAgents: 0,
        pages: [{ label: "/resources/ai-agents-intro-course", pageviews: 43 }],
        sources: [
          { label: "Direct", pageviews: 32 },
          { label: "www.linkedin.com", pageviews: 28 },
        ],
      },
      showShareLinks: false,
    }),
  );
  assert.match(html, /data-chart="pageviews"/);
  assert.match(html, /data-scale="people"[^>]*>80</);
  assert.match(html, /data-tick="people"[^>]*>20</);
  assert.match(html, /data-tick="people"[^>]*>40</);
  assert.match(html, /data-tick="people"[^>]*>60</);
  assert.match(html, /data-scale="agents"[^>]*>3</);
  assert.match(html, /data-tick="agents"[^>]*>1</);
  assert.match(html, /data-tick="agents"[^>]*>2</);
  assert.match(html, /data-origin="left"/);
  assert.match(html, /preserveAspectRatio="none"/);
  assert.match(html, /data-series="people"/);
  assert.match(html, /data-series="agents"/);
  assert.doesNotMatch(html, /data-bar="agents"/);
  assert.match(html, /data-scroll="list"/);
  assert.match(html, /lg:grid-cols-4/);
  assert.match(html, /lg:grid-cols-3/);
  assert.match(html, /Top agents/);
  assert.match(html, /▲ 245% vs prev\./);
  assert.match(html, /#8B5CF6/);
  assert.match(html, /#F59E0B/);
  assert.match(html, /Dec 4/);
  assert.match(html, /Dec 10: 61 people, 1 agent/);
  assert.doesNotMatch(html, /break-words/);
});

test("the overview shows people before the first visit and has no install guide", () => {
  const html = renderToStaticMarkup(
    createElement(OverviewView, {
      base: "/sites/abc",
      query: { from: "2026-12-03", to: "2026-12-09", agent: null, category: null, verification: null, visit: null },
      now: new Date("2026-12-09T12:00:00Z"),
      overview,
      panel: unseen,
      showShareLinks: false,
    }),
  );
  assert.match(html, />People</);
  assert.match(html, />Agents</);
  assert.match(html, /counted separately/);
  assert.match(html, /Dec 9/);
  assert.match(html, /Dec 10: 8 people, 1 agent/);
  assert.doesNotMatch(html, />Agent visits</);
  assert.doesNotMatch(html, /0 page views/);
  assert.doesNotMatch(html, /Add this to your website/);
});
