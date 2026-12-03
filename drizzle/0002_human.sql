-- drizzle/0002_human.sql
ALTER TABLE "sites" ADD COLUMN "human_analytics" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
CREATE TABLE human_pageviews (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  ts timestamptz NOT NULL,
  view_id text NOT NULL,
  visitor_hash text NOT NULL,
  path text NOT NULL,
  referrer_host text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  country text,
  device text NOT NULL,
  browser text NOT NULL,
  os text NOT NULL,
  engaged_seconds integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id, ts)
) PARTITION BY RANGE (ts);
--> statement-breakpoint
CREATE TABLE human_pageviews_default PARTITION OF human_pageviews DEFAULT;
--> statement-breakpoint
CREATE INDEX human_pageviews_site_ts ON human_pageviews (site_id, ts);
--> statement-breakpoint
CREATE INDEX human_pageviews_site_view ON human_pageviews (site_id, view_id);
--> statement-breakpoint
CREATE INDEX human_pageviews_site_hash_ts ON human_pageviews (site_id, visitor_hash, ts);
--> statement-breakpoint
CREATE TABLE human_daily (
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  day date NOT NULL,
  pageviews integer NOT NULL,
  uniques integer NOT NULL,
  visits integer NOT NULL,
  bounces integer NOT NULL,
  engaged_seconds integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (site_id, day)
);
--> statement-breakpoint
CREATE TABLE human_daily_pages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  day date NOT NULL,
  path text,
  is_other boolean NOT NULL DEFAULT false,
  pageviews integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX human_daily_pages_key ON human_daily_pages (site_id, day, is_other, path) NULLS NOT DISTINCT;
--> statement-breakpoint
CREATE TABLE human_daily_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  day date NOT NULL,
  referrer_host text,
  utm_source text,
  is_other boolean NOT NULL DEFAULT false,
  pageviews integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX human_daily_sources_key ON human_daily_sources (site_id, day, is_other, referrer_host, utm_source) NULLS NOT DISTINCT;
--> statement-breakpoint
CREATE TABLE human_daily_countries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  day date NOT NULL,
  country text,
  pageviews integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX human_daily_countries_key ON human_daily_countries (site_id, day, country) NULLS NOT DISTINCT;
--> statement-breakpoint
CREATE TABLE human_daily_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  day date NOT NULL,
  device text NOT NULL,
  browser text NOT NULL,
  os text NOT NULL,
  pageviews integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (site_id, day, device, browser, os)
);
