-- drizzle/0002_human.sql
ALTER TABLE "sites" ADD COLUMN "human_analytics" boolean DEFAULT true NOT NULL;
