// src/db/schema.ts
import { sql } from "drizzle-orm";
import {
  boolean,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const teams = pgTable("teams", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  createdAt: createdAt(),
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  teamId: uuid("team_id")
    .notNull()
    .references(() => teams.id, { onDelete: "cascade" }),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  createdAt: createdAt(),
});

export const sites = pgTable(
  "sites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    domain: text("domain").notNull(),
    publicKey: text("public_key").notNull().unique(),
    secretKeyHash: text("secret_key_hash").notNull().unique(),
    platform: text("platform"),
    robotsTxt: text("robots_txt"),
    robotsFetchedAt: timestamp("robots_fetched_at", { withTimezone: true }),
    llmsPaths: text("llms_paths").array().notNull().default(sql`'{}'::text[]`),
    reportRecipients: text("report_recipients").array().notNull().default(sql`'{}'::text[]`),
    humanAnalytics: boolean("human_analytics").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("sites_team_domain").on(t.teamId, t.domain)],
);

export const shareLinks = pgTable("share_links", {
  id: uuid("id").primaryKey().defaultRandom(),
  teamId: uuid("team_id")
    .notNull()
    .references(() => teams.id, { onDelete: "cascade" }),
  siteId: uuid("site_id")
    .notNull()
    .references(() => sites.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: createdAt(),
});

export const aiReferrals = pgTable(
  "ai_referrals",
  {
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    source: text("source").notNull(),
    landingPath: text("landing_path").notNull(),
    count: integer("count").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.siteId, t.day, t.source, t.landingPath] })],
);

export const agentIpRanges = pgTable(
  "agent_ip_ranges",
  {
    id: serial("id").primaryKey(),
    agent: text("agent").notNull(),
    cidr: text("cidr").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("agent_ip_ranges_agent").on(t.agent)],
);

export const salts = pgTable("salts", {
  day: date("day", { mode: "string" }).primaryKey(),
  salt: text("salt").notNull(),
  createdAt: createdAt(),
});
