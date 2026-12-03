-- drizzle/0001_agent_events.sql
CREATE TABLE agent_events (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  ts timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL CHECK (source IN ('snippet', 'worker', 'wordpress')),
  visit_id text NOT NULL,
  agent text NOT NULL,
  category text NOT NULL CHECK (category IN ('training_crawler', 'search_crawler', 'user_fetcher', 'browser_agent', 'unidentified_automation')),
  verification text NOT NULL CHECK (verification IN ('verified', 'likely', 'unverified', 'spoofed')),
  score smallint,
  type text NOT NULL,
  path text NOT NULL,
  ip text,
  asn integer,
  as_org text,
  country text,
  robots_allowed boolean,
  is_llms boolean NOT NULL DEFAULT false,
  raw jsonb NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (id, ts)
) PARTITION BY RANGE (ts);
--> statement-breakpoint
CREATE TABLE agent_events_default PARTITION OF agent_events DEFAULT;
--> statement-breakpoint
CREATE INDEX agent_events_site_ts ON agent_events (site_id, ts);
--> statement-breakpoint
CREATE INDEX agent_events_site_agent_ts ON agent_events (site_id, agent, ts);
--> statement-breakpoint
CREATE INDEX agent_events_site_visit_ts ON agent_events (site_id, visit_id, ts);
