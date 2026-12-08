# Platinum Radar: raw agent retention

Date: 2026-12-07

Extends [2026-12-02-platinum-radar-design.md](./2026-12-02-platinum-radar-design.md), [2026-12-03-radar-human-analytics-design.md](./2026-12-03-radar-human-analytics-design.md), and [2026-12-04-radar-dashboard-design.md](./2026-12-04-radar-dashboard-design.md). Where they differ, this spec wins.

This is the retention piece of Plan 4. The scheduler that replaces the startup timers, the Monday email, and the Hetzner backups are later specs.

## Outcome

Raw `agent_events` older than the dashboard's retention window are deleted. A chart for that day still reads `daily_agent_stats`. A day with no rollup row is filled from its raw events first, then the raw events go.

Success looks like this:

- On 4 December 2026, with `RETENTION_DAYS` 90, events before 5 September 00:00 UTC can be deleted. Events on 5 September stay.
- A site-day that already has a `daily_agent_stats` row keeps that row, unchanged. Its raw events are then deleted.
- A site-day before the cutoff with raw events and no rollup row is filled by the existing per-site writer. The raw events are deleted after that row exists.
- A site whose fill fails keeps its raw events. Other sites on that day still lose theirs when their rollup row exists.
- A month partition is dropped only when its exclusive upper bound is at or before the cutoff and it contains no rows. `agent_events_default` stays.
- `human_pageviews`, `human_daily`, and `ai_referrals` stay. Days inside retention stay, including the cutoff day, today, and yesterday.

## 1. Cutoff

The cutoff is the UTC day `RETENTION_DAYS` before today, the same day `insideRetention` uses. Today is the UTC date of `now`. Events with `ts` strictly before that day's `00:00:00.000Z` are eligible. Events on the cutoff day are inside retention and stay.

With the default of 90 and `now` at `2026-12-04T12:00:00Z`, the cutoff is `2026-09-05T00:00:00.000Z`. An event at `2026-09-04T23:00:00Z` is eligible. An event at `2026-09-05T00:00:00Z` stays. `now` at `2026-12-04T00:30:00Z` uses that same midnight. The window is calendar days, not a rolling count of milliseconds from the clock time.

## 2. The job

`deleteExpiredAgentEvents(db, pool, now)` runs once, directly, at startup. It also runs from a seventh startup timer whose delay is the next 01:00 UTC. When that timer fires, the job runs and the next 01:00 is armed. The existing six timers stay: human catch-up, human minute 5, human 00:20, agent catch-up, agent minute 5, and agent 00:15. The startup list of scheduled delays is seven long. The direct startup call is not one of those seven.

The job takes advisory lock `7_274_004` on one pool connection. The human rollup lock is `7_274_002`. The agent rollup lock is `7_274_003`. The migration lock is `7_274_001`. The retention lock is acquired first. The rollup lock, when needed, is acquired second.

A site-day is the pair (`site_id`, UTC day of `ts`). It has a rollup when any `daily_agent_stats` row exists for that site and day.

For site-days before the cutoff:

1. Each site-day that has raw events and no rollup row is filled by the same per-site writer the daily rollup uses. The fill holds the agent rollup lock. A site-day that already has a row is left as it is. The whole-day rebuild is not used, because that rewrite would replace rows this job must keep.
2. One delete removes raw events before the cutoff whose site-day has a rollup row.
3. Each child of `agent_events` whose name matches `agent_events_yYYYYmMM` is dropped when its exclusive upper bound is at or before the cutoff and the partition contains no rows. The upper bound is the one read from the partition name, so `agent_events_y2026m08` ends at `2026-09-01T00:00:00.000Z`. `agent_events_default` is never dropped.

## 3. Failures

The retention lock is tried once. When another instance holds it, the run logs and returns. Nothing is filled, deleted, or dropped. The next startup or the next 01:00 tries again.

The rollup lock is tried once, and only around the fill. When it is busy, the fill is skipped for this run. Site-days that already have a rollup row are still deleted. The missing days stay raw until a later run gets the lock.

One site's fill is one transaction. A failure is logged and that site-day is skipped. Its raw events stay, so a partition that still holds them stays. The other sites continue. When every missing site-day fails, the error is logged and the delete still runs for the site-days that already had a row.

The delete is one statement. When it throws, no partition is dropped. A partition is considered only after that statement commits. One partition that fails to drop is logged, and the loop continues with the rest.

A throw from the direct startup call is logged. The seven timers are still armed. A throw from the timer is logged, and the next 01:00 is still armed. The server still boots.

Live intake cannot write into this window. A stored timestamp more than one hour behind `now`, or more than five minutes ahead of `now`, is replaced with `now`. A request that arrives during the job lands on today. This spec does not change that clamp.

## 4. Tests

The database tests pin `now` at `2026-12-04T12:00:00Z` and `RETENTION_DAYS` at 90. The cutoff is `2026-09-05T00:00:00.000Z`.

- An event on 4 September is eligible. An event on 5 September stays. Today and yesterday stay.
- A site-day on 4 September that already has a rollup with 7 pageviews loses its raw events. The stored pageviews stay 7.
- A site-day on 4 September with events and no rollup gains a rollup that matches those events, and then the raw events are gone.
- Two sites share 4 September. Site A already has 7 pageviews, and that 7 stays. Site B has events and no row, so B is filled and B's events go.
- A forced failure on B's fill keeps B's events. Site A, which already has a rollup, still loses its raw events. The month partition stays because B's rows are still in it.
- An empty `agent_events_yYYYYmMM` partition whose exclusive upper bound is at or before the cutoff is dropped. `agent_events_default` stays. A partition that still holds a skipped site's rows stays.
- Rows in `human_pageviews`, `human_daily`, and `ai_referrals` from before the cutoff stay.
- A second caller, while `7_274_004` is held, returns without deleting. The events are still there.

Startup arms seven timers. The new delay is the next 01:00 UTC. The existing six delays stay. A thrown direct run is logged, and the seven timers are still armed.

## 5. Left for later specs

- One scheduler in place of the startup timers.
- The Monday email.
- Nightly `pg_dump` backups to a Hetzner Storage Box.
- Deleting human raw rows. Those already expire by dropping partitions older than 60 days.
