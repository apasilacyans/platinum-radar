// src/components/dashboard/SectionViews.test.ts
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import test from "node:test";
import { AgentHistoryView } from "./AgentHistoryView";
import { AgentsView } from "./AgentsView";
import { InterestsView } from "./InterestsView";
import { PagesView } from "./PagesView";
import { VisitsView } from "./VisitsView";

const query = {
  from: "2026-12-05",
  to: "2026-12-11",
  agent: null,
  category: null,
  verification: null,
  visit: null,
};

test("agents are cards with totals, not a wide table", () => {
  const html = renderToStaticMarkup(
    createElement(AgentsView, {
      base: "/sites/abc",
      query,
      agents: [
        {
          agent: "HeadlessChrome",
          visits: 3,
          pages: 4,
          firstSeen: "2026-12-09",
          lastSeen: "2026-12-10",
          verifiedPercent: 100,
          robotsViolations: 0,
          llmsHits: 1,
        },
      ],
    }),
  );
  assert.match(html, /HeadlessChrome/);
  assert.match(html, /Verified/);
  assert.match(html, /100%/);
  assert.match(html, /href="\/sites\/abc\/agents\/HeadlessChrome\?from=2026-12-05&amp;to=2026-12-11"/);
  assert.match(html, /First seen Dec 9 · Last seen Dec 10/);
  assert.match(html, /Robots 0 · llms.txt 1/);
  assert.doesNotMatch(html, /<table/);
  assert.doesNotMatch(html, /break-all/);
});

test("pages keep the path on one line and name the agents", () => {
  const html = renderToStaticMarkup(
    createElement(PagesView, {
      paths: [
        {
          path: "/resources/ai-agents-intro-course",
          pageviews: 4,
          agents: [{ agent: "HeadlessChrome", pageviews: 4 }],
          moreAgents: 0,
          averageScroll: 40,
          clicks: [],
        },
      ],
      clicksNote: "shown",
      blind: { paths: ["/old-page"] },
    }),
  );
  assert.match(html, /title="\/resources\/ai-agents-intro-course"/);
  assert.match(html, /HeadlessChrome · 4/);
  assert.match(html, /page views/);
  assert.match(html, /Blind spots/);
  assert.doesNotMatch(html, /break-all/);
});

test("a visit shows the agent and the session steps", () => {
  const html = renderToStaticMarkup(
    createElement(VisitsView, {
      pathname: "/sites/abc/visits",
      query,
      report: {
        kind: "visits",
        visitIds: ["v1"],
        visits: [{ visitId: "v1", agent: "HeadlessChrome", at: new Date("2026-12-10T14:36:00.000Z") }],
        steps: [{ ts: new Date("2026-12-10T14:36:00.000Z"), elapsedMs: 0, type: "pageview", label: "/pricing" }],
      },
    }),
  );
  assert.match(html, /HeadlessChrome/);
  assert.match(html, /This session/);
  assert.match(html, /\/pricing/);
  assert.match(html, /pageview/);
  assert.match(html, /visit=v1/);
});

test("interests show the top topic and the topic bars", () => {
  const html = renderToStaticMarkup(
    createElement(InterestsView, {
      report: {
        topics: [
          { topic: "pricing", count: 4 },
          { topic: "about", count: 1 },
        ],
        rawNote: "shown",
      },
    }),
  );
  assert.match(html, /Top topic/);
  assert.match(html, /pricing/);
  assert.match(html, /#10B981/);
});

test("an agent history lists sessions by time", () => {
  const html = renderToStaticMarkup(
    createElement(AgentHistoryView, {
      agent: "HeadlessChrome",
      base: "/sites/abc",
      query,
      history: {
        kind: "visits",
        visits: [{ visitId: "v1", startedAt: new Date("2026-12-10T14:36:00.000Z") }],
      },
    }),
  );
  assert.match(html, /Dec 10, 14:36 UTC/);
  assert.match(html, /Open the session/);
  assert.match(html, /href="\/sites\/abc\/visits\?from=2026-12-05&amp;to=2026-12-11&amp;visit=v1"/);
});

test("older agent history lists daily totals instead of sessions", () => {
  const html = renderToStaticMarkup(
    createElement(AgentHistoryView, {
      agent: "HeadlessChrome",
      base: "/sites/abc",
      query,
      history: {
        kind: "days",
        days: [{ day: "2026-12-10", visits: 2, pageviews: 3 }],
      },
    }),
  );
  assert.match(html, /Daily totals/);
  assert.match(html, /Dec 10/);
  assert.match(html, /2 visits/);
  assert.match(html, /3 page views/);
  assert.doesNotMatch(html, /Open the session/);
});
