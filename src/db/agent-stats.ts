// src/db/agent-stats.ts
// Created by drizzle/0003_agent_stats.sql. The table is not in schema.ts,
// so drizzle-kit does not try to manage it.
// daily_agent_stats keeps a surrogate id because a primary key cannot include
// nulls; the unique index (NULLS NOT DISTINCT) lives only in the SQL.
import { date, integer, pgTable, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const dailyAgentStats = pgTable("daily_agent_stats", {
  id: uuid("id").primaryKey().defaultRandom(),
  teamId: uuid("team_id").notNull(),
  siteId: uuid("site_id").notNull(),
  day: date("day", { mode: "string" }).notNull(),
  agent: text("agent").notNull(),
  category: text("category").notNull(),
  verification: text("verification").notNull(),
  path: text("path"),
  events: integer("events").notNull(),
  pageviews: integer("pageviews").notNull(),
  visits: integer("visits").notNull(),
  maxScroll: smallint("max_scroll"),
  robotsViolations: integer("robots_violations").notNull(),
  llmsHits: integer("llms_hits").notNull(),
  createdAt: createdAt(),
});
