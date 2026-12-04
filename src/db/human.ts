// src/db/human.ts
// Created by drizzle/0002_human.sql. The partitioned table is not in schema.ts,
// so drizzle-kit does not try to manage it.
// human_daily keeps a composite primary key. The four breakdown tables use a surrogate id because
// a primary key cannot include nulls; their unique indexes (NULLS NOT DISTINCT) live only in the SQL.
import { boolean, date, integer, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const humanPageviews = pgTable("human_pageviews", {
  id: uuid("id").notNull().defaultRandom(),
  teamId: uuid("team_id").notNull(),
  siteId: uuid("site_id").notNull(),
  ts: timestamp("ts", { withTimezone: true }).notNull(),
  viewId: text("view_id").notNull(),
  visitorHash: text("visitor_hash").notNull(),
  path: text("path").notNull(),
  referrerHost: text("referrer_host"),
  utmSource: text("utm_source"),
  utmMedium: text("utm_medium"),
  utmCampaign: text("utm_campaign"),
  country: text("country"),
  device: text("device").notNull(),
  browser: text("browser").notNull(),
  os: text("os").notNull(),
  engagedSeconds: integer("engaged_seconds"),
  createdAt: createdAt(),
});

export const humanDaily = pgTable(
  "human_daily",
  {
    teamId: uuid("team_id").notNull(),
    siteId: uuid("site_id").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    pageviews: integer("pageviews").notNull(),
    uniques: integer("uniques").notNull(),
    visits: integer("visits").notNull(),
    bounces: integer("bounces").notNull(),
    engagedSeconds: integer("engaged_seconds").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.siteId, t.day] })],
);

export const humanDailyPages = pgTable("human_daily_pages", {
  id: uuid("id").primaryKey().defaultRandom(),
  teamId: uuid("team_id").notNull(),
  siteId: uuid("site_id").notNull(),
  day: date("day", { mode: "string" }).notNull(),
  path: text("path"),
  isOther: boolean("is_other").notNull().default(false),
  pageviews: integer("pageviews").notNull(),
  createdAt: createdAt(),
});

export const humanDailySources = pgTable("human_daily_sources", {
  id: uuid("id").primaryKey().defaultRandom(),
  teamId: uuid("team_id").notNull(),
  siteId: uuid("site_id").notNull(),
  day: date("day", { mode: "string" }).notNull(),
  referrerHost: text("referrer_host"),
  utmSource: text("utm_source"),
  isOther: boolean("is_other").notNull().default(false),
  pageviews: integer("pageviews").notNull(),
  createdAt: createdAt(),
});

export const humanDailyCountries = pgTable("human_daily_countries", {
  id: uuid("id").primaryKey().defaultRandom(),
  teamId: uuid("team_id").notNull(),
  siteId: uuid("site_id").notNull(),
  day: date("day", { mode: "string" }).notNull(),
  country: text("country"),
  pageviews: integer("pageviews").notNull(),
  createdAt: createdAt(),
});

export const humanDailyDevices = pgTable("human_daily_devices", {
  id: uuid("id").primaryKey().defaultRandom(),
  teamId: uuid("team_id").notNull(),
  siteId: uuid("site_id").notNull(),
  day: date("day", { mode: "string" }).notNull(),
  device: text("device").notNull(),
  browser: text("browser").notNull(),
  os: text("os").notNull(),
  pageviews: integer("pageviews").notNull(),
  createdAt: createdAt(),
});
