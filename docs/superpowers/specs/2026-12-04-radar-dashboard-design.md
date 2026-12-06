# Platinum Radar: dashboard and share links

Date: 2026-12-04

Extends [2026-12-02-platinum-radar-design.md](./2026-12-02-platinum-radar-design.md) and [2026-12-03-radar-human-analytics-design.md](./2026-12-03-radar-human-analytics-design.md). Where they differ, this spec wins.

## Outcome

A site owner opens one site and sees what agents did, on the same dates as the People panel. A client opens a share link and sees that site read-only, without an account.

Success looks like this:

- Overview, Agents, Pages, Visits, and Interests share one date range and the same agent, category, and verification filters.
- Overview, Agents, and Pages read `daily_agent_stats` for every day in the range, including days older than `RETENTION_DAYS`. Click lists are the exception: they come from raw events and only inside retention.
- Visits and Interests show raw detail only when the whole range is inside retention. Otherwise they say "Older than retention" and show none of that detail.
- A share link is shown once. After that, only a hash is stored. An unknown, revoked, or expired token returns 404.
- Raw `agent_events` are not deleted. The weekly email is not sent. Both stay in Plan 4.

## 1. Date range and filters

Dates are UTC days, `YYYY-MM-DD`, inclusive. The default is the last 7 days, today included, the same window as `lastDays(now, 7)`. Presets are 7, 30, and 90 days, plus a custom `from` and `to`. A missing or inverted range falls back to the last 7 days. `from` later than today is clamped to today.

The address carries `from`, `to`, `agent`, `category`, and `verification`. Visits adds `visit`. An unknown filter value is ignored and the page shows the unfiltered range.

Overview, Agents, Pages, Visits, and Interests apply all three filters. The People panel uses `from` and `to` only.

A range is inside retention when `from` is on or after the UTC day `RETENTION_DAYS` before today. With the default of 90, a range starting that day is inside. A range starting one day earlier is not, even when `to` is today.

## 2. Daily agent stats

`daily_agent_stats` is the read model for Overview, Agents, and Pages. Every row carries `team_id`.

Grain: `site_id`, `day`, `agent`, `category`, `verification`, `path`.

| column | meaning |
| --- | --- |
| `path` | pathname only, query and hash dropped, sliced to 2048 characters. Empty becomes `/`. Null on the daily total row. |
| `events` | count of raw events in the group |
| `pageviews` | count of events whose type is `pageview` |
| `visits` | distinct `visit_id` values in the group |
| `max_scroll` | greatest scroll `depth` (25, 50, 75, or 100) on `scroll` events. Null when the group has no scroll event. Null on the daily total row. |
| `robots_violations` | events with `robots_allowed = false` |
| `llms_hits` | events with `is_llms = true` |

A visit that opens two paths counts on both path rows. A visit that crosses midnight counts on both days. Summing `visits` across path rows overcounts a visit, so daily totals are stored on their own rows.

The daily total row has `path` null. Its `visits` and `pageviews` are distinct for that site, day, agent, category, and verification, not summed from the path rows. Page lists skip null paths. Unique indexes use `NULLS NOT DISTINCT` so the null path is still one row per group. The primary key is a surrogate id, because a unique constraint on a nullable path cannot be the primary key.

`pageviews` is new relative to the foundation spec. This spec wins.

### Rebuild

Rebuilding a day deletes that site's rows for that UTC day and inserts them again. One site per transaction. A site that throws is logged and skipped. The other sites for that day still finish. If every site throws, the job throws. If at least one site finishes, the job succeeds.

The lock is `AGENT_ROLLUP_LOCK = 7_274_003`, a session advisory lock on one pooled connection. It is not the People panel lock `7_274_002`.

| job | when |
| --- | --- |
| rebuild the current UTC day | every hour, at minute 5 |
| rebuild yesterday | daily at 00:15 UTC |
| catch-up | startup, and then the timers above |

Catch-up rebuilds a UTC day that still has raw `agent_events` for a site and has no `daily_agent_stats` row for that site and day. A day that already has a row is left alone. Today is included when it is missing.

Yesterday's run retries a busy lock three times, 100 ms apart, then logs and skips. It does not delete raw events. The hourly run skips immediately when the lock is busy. The next hour tries again.

Today's charts are at most one hour behind. Yesterday stays frozen at 00:15 UTC.

The migration is hand-written SQL plus a journal entry. Do not run `drizzle-kit generate`.

## 3. Pages

Navigation inside a site: Overview, Agents, Pages, Visits, Interests. The current site page becomes Overview. The latest-events table and the separate "last 7 days" referral block go away. Their numbers live on Overview.

Charts are plain bars with the count written beside them. No chart library. Copy is English.

An agent range with no rollup rows says "No agents in this range." An empty People range says "No people in this range."

### Overview

`/sites/{id}`.

The install block stays at the top for the owner. Under it:

- Visits per day, from the daily total rows. Every day in the range is listed. Each category with at least one visit draws a bar and the count. Categories are `training_crawler`, `search_crawler`, `user_fetcher`, `browser_agent`, and `unidentified_automation`.
- Top 10 agents by visits in the range.
- The share of visits labelled verified, likely, unverified, and spoofed.
- Agents whose earliest rollup day on this site falls inside the range. That earliest day ignores the category and verification filters, so a filter cannot make an old agent look new.
- AI referrals by source, summed from `ai_referrals` for the days in the range. Those rows are human referrals and ignore the three filters.

The People panel sits under those charts. Its heading names the selected range. The comparison window is the previous span of the same length.

### Agents

`/sites/{id}/agents`.

One row per agent: visits, pages (distinct non-null paths with a pageview), first seen, last seen, percent verified, robots violations, and `llms.txt` hits. Visits, pages, violations, and hits are for the selected range. First seen and last seen are the earliest and latest rollup day for that agent on this site, across every stored day. Percent verified is verified visits divided by all visits on the daily total rows in the range. Zero visits shows 0%. Rows sort by visits, then agent name.

A row opens `/sites/{id}/agents/{agent}`.

When the range is inside retention, the history is that agent's visits, newest first, at most 100. Each visit links to Visits with that `visit` id. When the range starts before retention, the history is one row per day from the daily total rows (visits and pageviews), plus the sentence "Older than retention." It does not list visits.

### Pages

`/sites/{id}/pages`.

The top 100 paths by pageviews. Each row shows pageviews, the agents that read it (top 5 by pageviews, then the count of the rest), and the average `max_scroll` weighted by pageviews, ignoring null depths. No scroll in the range leaves the depth blank.

When the range is inside retention, each of those paths also lists up to 5 clicked elements from raw `click` events whose category is `browser_agent`. The label is the tag plus the stored text. Clicks group by `selector`. When the range starts before retention, that list says "Older than retention" and is empty.

**Blind spots** use a fixed window, the last 30 UTC days, and ignore the date filter and the three filters. The page fetches `https://{domain}/sitemap.xml` through the existing site-file fetch, so a private address, a bad redirect, or a non-http hop is refused. The budget is 6 seconds and the first 500 `<loc>` URLs. A sitemap index may include same-site child sitemaps inside that same budget. Paths are pathname only and must be on the site's domain. A URL with no pageview on any rollup row in those 30 days is a blind spot. A failed fetch says "Sitemap could not be read." The path list above it still shows.

### Visits

`/sites/{id}/visits`.

When the range starts before retention, the page says "Older than retention" and lists nothing.

When the range is inside retention, it lists up to 100 visits in the filtered raw events, newest first. `visit` selects one. A missing `visit` opens the newest. The open visit is an ordered list of `pageview`, `scroll`, `click`, and `copy` events. Order is `ts`, then `id`. The time beside a step is the elapsed time since the first event of that visit. A pageview shows the pathname. A scroll shows its depth. A click shows the tag and text. A copy shows the stored text, already capped at 500 characters.

### Interests

`/sites/{id}/interests`.

Topics, first match wins, in this order. A match is a whole word, letters and digits, case-insensitive. `plan` matches `plan` and does not match `planning` or `platinum`.

| topic | words |
| --- | --- |
| `pricing` | price, pricing, plan, billing |
| `contact` | contact, support, email |
| `hours` | hour, hours, opening |
| `location` | location, address, map, store |
| `products` | product, products, shop, catalog, item |
| `about` | about, team, company |
| `policies` | privacy, terms, policy, legal |
| `other` | no match |

Path counts come from non-null rollup rows in the filtered range. Each path is classified once from its pathname. The count added is the sum of `visits` on that path. This works for any range.

Copied text and search parameters count only when the range is inside retention. A `copy` event adds one for its text. A `pageview` adds one for each value of `q`, `s`, `search`, and `query` in its stored path. Outside retention those two sources add nothing, and the page says "Older than retention" beside them. The path topics still show.

## 4. Share links

The `share_links` table from Plan 1 is the store. This plan does not create a second table.

The owner creates a link on Overview. The token is 32 characters from `base64url` (`randomBytes(24)`). The database stores `hashKey(token)` and not the token. The full URL `{APP_URL}/s/{token}` is shown once, with a copy button. The list after that shows the created time and Revoke. Revoke sets `revoked_at` and keeps the row.

`expires_at` stays null. A link is dead when `revoked_at` is set, or when `expires_at` is in the past. Lookup hashes the token. An unknown, revoked, or expired token returns 404, with the same response for all three.

Routes under the token mirror the owner routes: `/s/{token}`, `/s/{token}/agents`, `/s/{token}/agents/{agent}`, `/s/{token}/pages`, `/s/{token}/visits`, `/s/{token}/interests`. The query string is the same.

The viewer is read-only. No login, no install snippet, no secret key, no other sites, and no revoke control. Every query uses the link's `team_id` and `site_id`. The People panel is included. With no human data it is an empty panel, not the install screen.

## 5. Failures and tests

Intake behaviour does not change. A dashboard query that finds no site for the signed-in team, or no live share link, returns 404.

Tests:

- A visit on two paths produces two path rows and one daily total row whose `visits` is 1.
- A visit that crosses midnight produces two days.
- The greatest scroll depth is kept. No scroll leaves `max_scroll` null.
- Robots violations and `llms.txt` hits count only the matching events.
- Rebuilding a day twice leaves the same rows.
- Catch-up skips a day that already has a row.
- A range whose `from` is one day before the retention cutoff yields no visit list and no click list.
- `plan` classifies as pricing and `platinum` classifies as other.
- A sitemap fetch to a private address is refused. A failed sitemap leaves the path list in place.
- The stored share token is the hash. Unknown and revoked tokens return 404. A share query for one site cannot read another site.

## 6. Left for later plans

- Deleting raw `agent_events` and dropping old partitions.
- The weekly email.
- The Cloudflare Worker, the WordPress plugin, platform detection beyond what Plan 1 already does, reverse DNS, and Web Bot Auth.
- A chart library.
- A live visitor feed.
- Setting `expires_at` on a share link. The read path already treats a past expiry as dead.
