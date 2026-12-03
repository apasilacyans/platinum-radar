// src/db/events.ts
// The table itself is created by drizzle/0001_agent_events.sql (partitioned by month).
// drizzle.config.ts only reads schema.ts, so drizzle-kit never tries to manage it.
import { boolean, integer, jsonb, pgTable, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const CATEGORIES = [
  "training_crawler",
  "search_crawler",
  "user_fetcher",
  "browser_agent",
  "unidentified_automation",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const VERIFICATIONS = ["verified", "likely", "unverified", "spoofed"] as const;
export type Verification = (typeof VERIFICATIONS)[number];

export const SOURCES = ["snippet", "worker", "wordpress"] as const;
export type EventSource = (typeof SOURCES)[number];

export const agentEvents = pgTable("agent_events", {
  id: uuid("id").notNull().defaultRandom(),
  teamId: uuid("team_id").notNull(),
  siteId: uuid("site_id").notNull(),
  ts: timestamp("ts", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  source: text("source").$type<EventSource>().notNull(),
  visitId: text("visit_id").notNull(),
  agent: text("agent").notNull(),
  category: text("category").$type<Category>().notNull(),
  verification: text("verification").$type<Verification>().notNull(),
  score: smallint("score"),
  type: text("type").notNull(),
  path: text("path").notNull(),
  ip: text("ip"),
  asn: integer("asn"),
  asOrg: text("as_org"),
  country: text("country"),
  robotsAllowed: boolean("robots_allowed"),
  isLlms: boolean("is_llms").notNull().default(false),
  raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
});
