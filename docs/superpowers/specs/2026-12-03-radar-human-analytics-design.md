# Platinum Radar: cookieless human analytics

Date: 2026-12-03

Extends [2026-12-02-platinum-radar-design.md](./2026-12-02-platinum-radar-design.md). Where the two differ, this spec wins.

## Outcome

Agent analytics stays the headline. Beside it, a site owner gets the basic numbers Google Analytics drops for people who refuse cookies: how many people, which pages, where they came from, which country, and what device.

A human page view sends two anonymous beacons. There are no cookies, no `localStorage`, no `sessionStorage`, and no fingerprint. The IP is used to derive a country and a daily visitor hash, then discarded. It is never written.

Success looks like this:

- A normal browser loads a page with the snippet and the install screen says the visit arrived, within a few seconds.
- The People panel shows unique visitors, visits, pageviews, bounce rate, average visit duration, a human-versus-agent chart, and lists of pages, sources, countries, and devices.
- The stored row has no IP. The same person on the next UTC day is a new hash, and yesterday's salt is gone.
- A visitor the server or the snippet decides is an agent never remains in the human tables. The agent pipeline records that visit as it does today.
- `HUMAN_ANALYTICS=off`, or the site toggle off, discards these beacons with `202`, so a cached snippet cannot record them.
- The snippet stays at or under 5 KB gzipped (5120 bytes).

## 1. Snippet

The install tag does not change:

```html
<script async src="{APP_URL}/a.js" data-site="pk_..."></script>
```

`GET /a.js` writes `HUMAN_ANALYTICS` into the bundle the same way it writes `AI_REFERRALS`. The gzip cap is 5120 bytes. No cookies, no storage APIs, no canvas or font fingerprint. Failures stay silent and a failed beacon is not retried.

**Page view, on load.** When `HUMAN_ANALYTICS` is on and the static score is below `DETECTION_THRESHOLD`, the snippet sends one beacon:

| field | rule |
| --- | --- |
| `kind` | `pageview` |
| `key` | the public site key |
| `viewId` | 16 random bytes, hex, held in memory for this page only |
| `path` | pathname only, at most 2048 characters |
| `referrerHost` | hostname of `document.referrer`, or null. Never the path or query |
| `utmSource`, `utmMedium`, `utmCampaign` | from the landing URL, each at most 200 characters, or null |

The query string is not sent, apart from those three UTM fields.

When the static score is already at the threshold, this beacon is not sent. The agent batch's own pageview is the record.

**Leave.** The snippet counts seconds while `document.visibilityState` is `visible`, capped at 1800. It sends one `leave` beacon on `pagehide`, through `navigator.sendBeacon`, falling back to `fetch` with `keepalive`:

| field | rule |
| --- | --- |
| `kind` | `leave` |
| `key`, `viewId` | the same values as the page view |
| `engagedSeconds` | whole seconds, 0 to 1800 |
| `verdict` | `agent` once the score has reached the threshold, otherwise `human` |

If a human page view was sent and the score later crosses the threshold, the snippet sends `leave` with `verdict: agent` immediately and sends no further human beacons. A page that was already at the threshold on load sends neither beacon. Agent behaviour events then follow the existing rules.

**AI referrals.** An `ai_referral` is a third beacon on top of the page view and the leave, under the existing referrer rules. It is unchanged.

A per-site switch cannot be baked into the one cached `/a.js`. The snippet may still send. The server drops the beacon when the site has human analytics off.

## 2. Intake

`POST /api/collect`, same endpoint, same public-key origin check, same `400` / `401` / `429` rules. A valid human beacon returns `202`.

Order for a `pageview`:

1. Unknown key: `401`. Bad shape: `400`. Nothing is written.
2. `HUMAN_ANALYTICS` is `off`, or `sites.human_analytics` is false: `202`, nothing written.
3. The user agent matches the agent registry, or the IP is in a published vendor range: `202`, nothing written to the human tables. This beacon is not an agent event. The agent pipeline records agents the way it already does.
4. Otherwise insert one `human_pageviews` row. A second page view with the same `site_id` and `viewId` is ignored. The snippet does not retry, so a duplicate only happens if the browser fires the beacon twice.

The visitor hash is `visitId(salt, siteId, ip, userAgent)` from `src/lib/ingest/visit.ts`. The salt is the existing `salts` row: one per UTC day, previous days deleted. Hashing happens at ingest. The IP is then dropped. Country comes from the enrichment Radar already uses. Device, browser, and OS come from a small in-repo user-agent parser, family names only:

- device: `desktop`, `mobile`, `tablet`, `other`
- browser: `chrome`, `safari`, `firefox`, `edge`, `other`
- os: `windows`, `macos`, `ios`, `android`, `linux`, `other`

A `leave` beacon updates `engaged_seconds` on every raw row with that `site_id` and `viewId`. `verdict: agent` deletes those rows instead. An unknown `viewId` returns `202` and changes nothing. That covers a visitor who was rejected as an agent, and a row whose partition has already been dropped.

## 3. Storage

Postgres only. Tenant tables carry `team_id`. There is no IP column.

### 3.1 Raw rows

`human_pageviews` is partitioned by month on `ts`, same machinery as `agent_events`. Columns: `id`, `team_id`, `site_id`, `ts`, `view_id`, `visitor_hash`, `path`, `referrer_host`, `utm_source`, `utm_medium`, `utm_campaign`, `country`, `device`, `browser`, `os`, `engaged_seconds` (null until a leave), `created_at`. Primary key `(id, ts)`.

Indexes: `(site_id, ts)`, `(site_id, view_id)`, `(site_id, visitor_hash, ts)`.

A month partition is dropped once its exclusive upper bound is 60 days old or older. Raw data therefore lives 60 to 90 days. Example: the September 2026 partition covers `[2026-09-01, 2026-10-01)`. It drops on a job run on or after 2026-11-30. The default partition is never dropped.

`sites.human_analytics` is a boolean, not null, default true.

### 3.2 Rollups

The dashboard reads rollups only. The install screen is the one exception: it looks for a raw row.

A rebuild deletes that site's rows for that UTC day and inserts them again, so running it twice does not double anything.

`human_daily`, one row per site per day: `pageviews`, `uniques`, `visits`, `bounces`, `engaged_seconds`.

- **Uniques** are distinct `visitor_hash` values that day. A range sums the days, so a person who returns is counted once per day.
- **Visit:** the same hash, ordered by `ts`. A gap of 30 minutes or more since the previous page view starts a new visit. A shorter gap stays in the same visit. A visit that crosses midnight is two visits, because each day is rolled up on its own.
- **Bounce:** a visit with one page view whose `engaged_seconds` is null or under 10.
- **Engaged seconds** sum the page views in the day. Null counts as 0. Average visit duration is that sum divided by `visits`.

`human_daily_pages`: top 100 paths by pageviews, plus one row with `is_other` true and a null path for the rest. `human_daily.pageviews` still counts every page view.

`human_daily_sources`: top 100 pairs of `referrer_host` and `utm_source`, plus one row with `is_other` true and both hosts null. A null host and null UTM source with `is_other` false is direct traffic.

`human_daily_countries` and `human_daily_devices` store every value. Both sets are bounded by the parsers above.

Days with no page views have no rollup rows.

### 3.3 Jobs

Same scheduler and advisory locks as the other jobs.

| job | when |
| --- | --- |
| rebuild the current UTC day for sites that have raw rows today, or a `human_daily` row today | every hour, at minute 5 |
| rebuild yesterday, then drop expired human partitions | daily 00:20 UTC |
| startup catch-up | rebuild the current day, and any older day that still has raw rows and no `human_daily` row |

Yesterday freezes at 00:20 UTC. A leave beacon after that still updates the raw row, and the dashboard does not see it. Twenty minutes covers a page that was open across midnight.

A failed job is logged and left for the next slot. Raw rows stay until a rebuild succeeds. One site failing does not stop the others.

## 4. Dashboard

On the site overview, under the agent charts, a People panel uses the same date range. It does not use the agent, category, or verification filters.

1. Five numbers, each against the previous window of the same length: unique visitors, visits, pageviews, bounce rate, average visit duration. A previous window of zero shows the number with no percentage.
2. One daily chart. Human bars are `human_daily.pageviews`. Agent bars inside `RETENTION_DAYS` count `agent_events` with `type = 'pageview'`. Older agent bars sum `daily_agent_stats.visits` and are labelled visits.
3. Four lists for the range, top 10 plus an other line when the rollup has one: pages, sources, countries, devices. A source shows the referrer host and, when present, the UTM source. Devices show the device type, with browser and OS on the second line.

The panel states that unique visitors are counted once per day, and that visits split at midnight.

Before the first human page view, the owner sees the install screen instead of the numbers: the domain they entered, the filled-in script tag with a copy button, and a check every 3 seconds for a raw row newer than when the screen opened. The first row turns the screen into the numbers. After five minutes with none, the screen says to load the site and keeps a button to check again. Share-link viewers skip the install screen and see an empty panel.

A range with no rollup rows says "No people in this range."

Adding a site stays one field, the domain. The display name defaults to the domain. Platform detection from the foundation spec still runs and does not block the add. The script and the waiting check are on the site screen immediately after that.

Share links include the People panel, read-only. The weekly email is unchanged.

## 5. Errors

- Snippet failures are silent. Beacons are not retried.
- Invalid human body: `400`. Unknown key: `401`. Rate limit: `429`. Nothing partial is written.
- Analytics off, an agent client, or an unknown leave: `202` and no human write.
- A rollup failure leaves the previous rollup in place. The next run replaces that day from raw, while the raw partition still exists.
- Country or user-agent parsing that finds nothing stores `other` for device, browser, and OS, and null for country.

## Testing

- A human page view stores the hash, path, referrer host, UTM fields, country, and device family. The row has no IP column and the IP appears nowhere in it.
- The same IP and user agent on two UTC days produce two hashes. After the day changes, only the new salt row remains.
- A registry user agent, and an IP in a vendor range, store no human row.
- A second page view with the same `viewId` does not add a row. A leave sets `engaged_seconds`. A leave with `verdict: agent` removes the row. An unknown `viewId` changes nothing.
- One page view under 10 seconds is a bounce. Two page views from the same hash 20 minutes apart are one visit and are not a bounce. A gap of 31 minutes is two visits.
- Rebuilding a day twice leaves the same totals. 150 page views across 120 paths become 100 path rows plus `other`, and `human_daily.pageviews` is 150.
- A partition whose upper bound is 60 days old is dropped. Its rollup rows remain.
- With human analytics off, a well-formed beacon returns `202` and writes nothing.
- The snippet gzips to 5120 bytes or less. A recorded human session sends one page view on load and one leave, and does not send agent behaviour events. A session that crosses the threshold sends `verdict: agent` and no further human beacons.
- The install screen shows the script, then shows the numbers once a human page view for that site has been stored.

## Out of scope

- Goals, funnels, custom events, heatmaps, web vitals, session replay, and a live visitor feed.
- City-level location, browser and OS versions, and unique visitors counted once across many days.
- Cross-filters such as "this country and this page".
- Serving the script from the customer's domain to get past ad blockers.
- Google sign-in, magic links, and SSO. Self-host keeps the password account. Hosted login is a separate spec.
- A human section in the weekly email.
- Changing agent retention, agent tables, or the agent pages.
