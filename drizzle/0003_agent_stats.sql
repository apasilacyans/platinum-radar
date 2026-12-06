-- drizzle/0003_agent_stats.sql
CREATE TABLE daily_agent_stats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  day date NOT NULL,
  agent text NOT NULL,
  category text NOT NULL,
  verification text NOT NULL,
  path text,
  events integer NOT NULL,
  pageviews integer NOT NULL,
  visits integer NOT NULL,
  max_scroll smallint,
  robots_violations integer NOT NULL,
  llms_hits integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX daily_agent_stats_grain ON daily_agent_stats (site_id, day, agent, category, verification, path) NULLS NOT DISTINCT;
