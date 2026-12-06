# Platinum Radar: self-hostable analytics for AI agents

Date: 2026-12-02

## Outcome

A website owner adds Platinum Radar to their site and learns which AI agents visit, when, what they read, what they scroll and click, and what they seem to be looking for. It is a small Google Analytics for agents. A cookieless people panel sits beside it, specified in [2026-12-03-radar-human-analytics-design.md](./2026-12-03-radar-human-analytics-design.md). Where the two differ, the human spec wins.

Platinum Radar is its own open-source repo (`platinum-radar`, AGPL-3.0). Anyone can self-host it with one `docker compose up`. Platinum runs the same code as a paid hosted version on Hetzner. Platinum's Neon database is never used.

Success looks like this:

- A visit from a real GPTBot shows as **verified**. A request that says `GPTBot` from an IP outside OpenAI's published ranges shows as **spoofed**.
- A headless Playwright session on a page with the snippet shows as a **likely browser agent**, with its pages, scroll depth, clicks, and copied text in order.
- A human visitor sends two anonymous beacons per page view, and a third when they arrived from an AI answer. No cookies, no stored IP. The human spec defines the payload and the People panel.
- A client opens a share link without logging in and sees which agents read which pages this week.
- A client gets a Monday email with this week's agents, compared with last week.
- A site the self-hoster runs on a €5 Hetzner server stays responsive at 2 million events a month.

## 1. Repo and stack

Next.js (current version, App Router), Drizzle, Postgres. One Docker image. `docker-compose.yml` runs the app, Postgres, and Caddy for HTTPS.

```text
platinum-radar/
  src/app/                  dashboard pages, share pages, API routes
  src/lib/agent-detect/     agent registry, classification, IP verification
  src/lib/ingest/           validation, enrichment, writes
  src/lib/jobs/             scheduler and background jobs
  src/lib/email/            weekly report
  src/db/                   Drizzle schema
  drizzle/                  migrations
  snippet/                  browser snippet source, bundled with esbuild, served by the /a.js route
  integrations/cloudflare-worker/
  integrations/wordpress/
  docker/                   Dockerfile, docker-compose.yml, Caddyfile
```

Configuration is environment variables:

| variable | default | meaning |
| --- | --- | --- |
| `DATABASE_URL` | required | Postgres connection |
| `APP_URL` | required | public URL, used in the snippet tag, share links, and emails |
| `AUTH_SECRET` | required | signs login sessions |
| `SMTP_URL` | unset | mail server; when unset and `RESEND_API_KEY` is unset, no email is sent |
| `RESEND_API_KEY` | unset | alternative to SMTP |
| `RETENTION_DAYS` | `90` | raw events older than this are deleted |
| `DETECTION_THRESHOLD` | `70` | snippet score needed before anything is sent |
| `AI_REFERRALS` | `on` | `off` disables human AI-referral counts |
| `HUMAN_ANALYTICS` | `on` | `off` discards human page-view and leave beacons |

Hosted billing is not in this repo and not in this spec. Every tenant-owned table carries `team_id` from the first migration, so the hosted version runs this code unchanged.

## 2. Collectors

Three collectors send to one intake endpoint.

### 2.1 Browser snippet

Installed with:

```html
<script async src="{APP_URL}/a.js" data-site="pk_..."></script>
```

`GET /a.js` returns the bundled snippet with `DETECTION_THRESHOLD`, `AI_REFERRALS`, and `HUMAN_ANALYTICS` written in, `Cache-Control: public, max-age=3600`. Under 5 KB gzipped (5120 bytes). No cookies, no `localStorage`, no `sessionStorage`. All code runs inside `try/catch`. It never throws into the host page and never logs to the console.

**Step 1, static signals at load.** Each signal records its raw value and contributes weight to a 0 to 100 score:

| signal | weight |
| --- | --- |
| `navigator.webdriver === true` | 60 |
| user agent contains `HeadlessChrome` or a registry browser-agent token | 60 |
| automation-tool globals or CDP leakage (Playwright, Puppeteer, Selenium markers) | 50 |
| WebGL renderer is a software renderer (`SwiftShader`, `llvmpipe`) | 25 |
| `navigator.languages` empty | 20 |
| `navigator.plugins` empty on a desktop Chromium user agent | 10 |
| window size exactly a common automation default (800×600, 1280×720, 1920×1080 with `outerHeight === innerHeight`) | 10 |
| notification permission quirk (`denied` from `Notification.permission` while the Permissions API says `prompt`) | 15 |

The score is capped at 100. Weights live in one file and are tuned against recorded fixtures.

**Step 2, behaviour.** When the static score is below the threshold, the snippet watches for up to 20 seconds, in memory only:

| signal | weight |
| --- | --- |
| a click with no `pointermove` in the 2 seconds before | 25 |
| click lands within 1 px of the target element's centre, twice | 20 |
| an event with `isTrusted === false` | 30 |
| three or more scroll jumps of identical distance | 15 |
| keystrokes less than 15 ms apart, five in a row | 25 |

When the score reaches the threshold, the snippet starts sending and also sends everything buffered so far. When 20 seconds pass without reaching it, the buffer is dropped and the visitor is treated as human for the rest of the page view. Human page-view and leave beacons follow the human spec, including the rule that a score already at the threshold skips the human page view.

**Captured once the visitor is an agent:**

- Fingerprint, once per page view: screen and viewport size, `devicePixelRatio`, timezone, languages, platform, `hardwareConcurrency`, `deviceMemory`, WebGL vendor and renderer, plugin names, a canvas hash, and the raw value of every detection signal.
- `pageview`: path, query string, title, referrer.
- `scroll`: depth milestones 25, 50, 75, 100, plus a timeline of `{t, y}` samples at most every 250 ms.
- `click`: tag, first 40 characters of text, `href`, a short CSS selector, coordinates.
- `pointer`: a summary per page view (point count, total distance, straight-line ratio).
- `keys`: timing between keystrokes only. Never the keys or the values.
- `form`: field `name` or `id` on focus, and form submit. Never values.
- `select` and `copy`: the selected text, first 500 characters.
- `visibility` and `focus` changes, and time on page and time visible, sent on `pagehide`.

Events are batched and sent with `navigator.sendBeacon` every 5 seconds and on `pagehide`, falling back to `fetch` with `keepalive`.

**Human visitors from AI answers.** When `AI_REFERRALS` is on and the visitor is human, and `document.referrer` is one of `chatgpt.com`, `chat.openai.com`, `perplexity.ai`, `claude.ai`, `gemini.google.com`, `copilot.microsoft.com`, or the landing URL has `utm_source` naming one of those, the snippet sends one `ai_referral` beacon on top of the human page-view and leave beacons: site key, landing path, source. No fingerprint and no visit ID on that beacon. The server increments a daily counter and does not store the IP. When `AI_REFERRALS` is `off`, the server also discards `ai_referral` events, so an old cached snippet cannot record them.

### 2.2 Cloudflare Worker

`integrations/cloudflare-worker`, with a Deploy to Cloudflare button. Environment: `RADAR_URL`, `RADAR_SECRET`.

The Worker passes every request to the origin unchanged and returns the origin's response. After that, inside `ctx.waitUntil`, it reports the request when any of these hold:

- the user agent matches the agent registry
- a `Signature`, `Signature-Input`, or `Signature-Agent` header is present
- the request looks like a script: user agent matches a script-client list (`python-requests`, `curl`, `Go-http-client`, `axios`, `node-fetch`, `Scrapy`, empty), or there is no `Accept-Language` and no `Sec-Fetch-Mode` header

The report holds: method, URL path and query, all request headers except `Cookie`, `Authorization`, and `Proxy-Authorization`, `CF-Connecting-IP`, the `request.cf` fields `asn`, `asOrganization`, `country`, `httpProtocol`, `tlsVersion`, `tlsCipher`, `botManagement` when present, response status, response bytes when known, and time to first byte.

Reporting has a 3 second timeout. Failures are swallowed. The site is never affected.

### 2.3 WordPress plugin

`integrations/wordpress`, shipped as a zip. A settings page holds the Radar URL, public key, and secret key. The plugin adds the snippet tag to every front-end page, and on `shutdown` applies the same reporting rule as the Worker and sends the same report shape with `wp_remote_post` and `blocking => false`. Behind a proxy, the IP comes from the first `X-Forwarded-For` entry only when `REMOTE_ADDR` is a private address.

### 2.4 Platform detection

When an owner adds a site, Radar fetches `https://{domain}/` with a 6 second timeout and recommends an install method:

| response | recommendation |
| --- | --- |
| `cf-ray` header | Cloudflare Worker + snippet |
| `wp-content` or `wp-json` in HTML or `Link` header | WordPress plugin |
| anything else | snippet, plus the Worker with instructions for putting the domain on Cloudflare's free plan |

A failed fetch shows all three options. Detection never blocks adding the site.

## 3. Intake

`POST /api/collect`.

- Public key (`pk_`, snippet): the request `Origin` hostname must equal the site domain or end with `.{domain}`. CORS allows that origin only. Events are stored with `source = 'snippet'`.
- Secret key (`sk_`, sent as `Authorization: Bearer`): no Origin check. Events are stored with `source = 'worker'` or `'wordpress'`, from the body.

Body is validated with zod. At most 50 events and 64 KB per request. Otherwise `400`. Unknown key returns `401`. Each site gets a token bucket of 100 requests per second, held in memory per process. Over the limit returns `429`. Valid requests return `202` and are written in one insert.

### 3.1 Enrichment

**Agent identity.** The registry in `src/lib/agent-detect/registry.ts` lists, per agent: name, vendor, user-agent pattern, robots.txt token, category, and verification method. Categories:

- `training_crawler`: GPTBot, ClaudeBot, CCBot, Bytespider, Meta-ExternalAgent, Amazonbot
- `search_crawler`: OAI-SearchBot, Claude-SearchBot, PerplexityBot, Googlebot, Bingbot, Applebot, DuckAssistBot
- `user_fetcher`: ChatGPT-User, Claude-User, Perplexity-User, Meta-ExternalFetcher, MistralAI-User
- `browser_agent`: anything flagged by the snippet
- `unidentified_automation`: reported by a server collector, no registry match

The list is data and grows over time.

**Verification label**, one per event:

- `verified`: the IP is in the vendor's published IP list, or passes forward-confirmed reverse DNS where the vendor documents a hostname, or the request carries a valid Web Bot Auth signature from a key directory the registry names.
- `spoofed`: the user agent claims a registry agent whose vendor publishes IP ranges, and the IP is outside them.
- `unverified`: a registry agent that cannot be checked.
- `likely`: a snippet event. Snippet events are never `verified`, and carry `score`.

Published IP lists (for example `https://openai.com/gptbot.json`) are refreshed daily into `agent_ip_ranges`. A failed refresh keeps the previous list.

**IP handling.** ASN, organisation, and country come from the iptoasn.com public-domain dataset, refreshed weekly. When the ASN is on the hosting-provider list shipped in the repo, the full IP is stored. Otherwise the IP is truncated to `/24` for IPv4 and `/48` for IPv6, and only that is stored. The truncation happens before the write.

**Visit ID.** `sha256(daily_salt || site_id || ip || user_agent)`, first 16 bytes. The salt rotates at 00:00 UTC and the previous salt is deleted. The full IP used here is never written unless the rule above allows it.

**Robots compliance.** Radar fetches each site's `robots.txt` once a day and stores it. Each event from a registry agent gets `robots_allowed` evaluated against the agent's robots token, then `*`, using standard longest-match rules. Missing `robots.txt` means allowed.

**`llms.txt`.** A request whose path is `/llms.txt`, `/llms-full.txt`, or any `.md` or `.txt` linked from the site's stored `llms.txt` is marked `is_llms = true`.

## 4. Storage

Postgres only. All tables have `created_at`. Tenant tables have `team_id`.

| table | purpose |
| --- | --- |
| `teams` | one per self-host install, many on hosted |
| `users` | email, password hash (argon2id), `team_id` |
| `sites` | `domain`, `public_key`, `secret_key_hash`, `platform`, `robots_txt`, `robots_fetched_at`, `llms_paths`, `report_recipients` (text[]) |
| `share_links` | `site_id`, `token` (32 random chars, stored hashed), `expires_at` null, `revoked_at` null |
| `agent_events` | one row per event, see below |
| `ai_referrals` | `site_id`, `day`, `source`, `landing_path`, `count`; unique on the first four |
| `daily_agent_stats` | `site_id`, `day`, `agent`, `category`, `verification`, `path`, `events`, `visits`, `max_scroll`, `robots_violations`, `llms_hits` |
| `agent_ip_ranges` | `agent`, `cidr`, `fetched_at` |
| `salts` | today's salt only |

`agent_events` columns: `id`, `team_id`, `site_id`, `ts`, `source`, `visit_id`, `agent`, `category`, `verification`, `score`, `type`, `path`, `ip` (full or truncated), `asn`, `as_org`, `country`, `robots_allowed`, `is_llms`, `raw` (`jsonb`: headers, fingerprint, signal values, event details).

`agent_events` is partitioned by month on `ts`. Indexes: `(site_id, ts)`, `(site_id, agent, ts)`, `(site_id, visit_id, ts)`.

## 5. Dashboard

Pages per site. Every page filters by date range, agent, category, and verification label.

1. **Overview**: visits per day by category, top agents, share of verified, likely, unverified, spoofed, agents seen for the first time in the range, AI referral counts by source.
2. **Agents**: one row per agent with visits, pages, first seen, last seen, % verified, robots violations, `llms.txt` hits. A row opens that agent's history.
3. **Pages**: pages by agent reads, which agents read each, average max scroll and top clicked elements for browser agents. **Blind spots**: URLs in the site's `sitemap.xml` with no agent event in the last 30 days.
4. **Visit timeline**: one visit as an ordered list of steps (page, scroll, click, copy, next page) with relative times.
5. **Interests**: topics from paths, query strings, copied text, and on-site search terms (`q`, `s`, `search`, `query` parameters), grouped by keyword rules into `pricing`, `contact`, `hours`, `location`, `products`, `about`, `policies`, `other`. Rules, not an AI model.

Pages older than `RETENTION_DAYS` read from `daily_agent_stats`. The visit timeline and interests need raw events and show "older than retention" outside that window.

**Access.** Owner login with email and password. The first visit to a fresh install creates the owner. Share links open the dashboard read-only for one site at `/s/{token}`, with no navigation to other sites. Revoked or expired tokens return `404`.

**Weekly email.** Mondays 08:00 UTC, per site, to the owner and to the site's `report_recipients`. Contents: visits and change versus last week, top 5 agents, new agents, spoofed count, top 5 pages, robots violations, AI referrals, and a share link. Sent through SMTP or Resend. With neither configured, the job does nothing.

## 6. Background jobs

An in-process scheduler starts with the server. A Postgres advisory lock per job keeps two app instances from running the same job.

| job | when |
| --- | --- |
| roll up yesterday into `daily_agent_stats` | daily 00:15 UTC |
| delete raw events older than `RETENTION_DAYS`, drop empty partitions | daily 01:00 UTC |
| rotate salt | daily 00:00 UTC |
| refresh vendor IP lists | daily 02:00 UTC |
| refresh `robots.txt` and `llms.txt` paths per site | daily 03:00 UTC |
| refresh ASN dataset | weekly |
| weekly email | Mondays 08:00 UTC |

A job that throws is logged and retried at its next slot. One site failing does not stop the others.

## 7. Hosted version on Hetzner

Same image and compose file. Postgres runs on the Hetzner server. `pg_dump` runs nightly to a Hetzner Storage Box, keeping 14 daily copies. A restore is tested once before the first paying client. Caddy handles HTTPS. Billing, plans, and signup are a separate spec.

## Errors

- Snippet: every failure is silent. A failed beacon is not retried.
- Worker and plugin: every failure is silent. The site response is never delayed or changed.
- Intake: invalid input gets `400`, unknown keys get `401`, rate limit gets `429`. Nothing partial is written from an invalid batch.
- A vendor IP list or ASN refresh that fails keeps the previous data.
- A `robots.txt` fetch that fails keeps the previous copy. With no copy, events get `robots_allowed = null`.

## Testing

Unit tests, no network:

- Registry: `GPTBot/1.2` is `training_crawler`, `ChatGPT-User` is `user_fetcher`, `python-requests/2.31` is `unidentified_automation`.
- Verification: a GPTBot user agent from an IP in the fixture range is `verified`, from outside is `spoofed`. A registry agent with no published list is `unverified`.
- IP handling: an IP on a hosting ASN is stored in full, a residential IP is stored as `/24`.
- Robots: `Disallow: /private` for `GPTBot` marks `/private/x` as not allowed for GPTBot and allowed for ClaudeBot.
- Snippet scoring against recorded fixtures: a Playwright headless capture scores at least 70, a recorded human session scores below 70.
- Intake: 51 events is `400`, a public key from another origin is rejected, a valid batch is written once.
- Retention: events older than `RETENTION_DAYS` are deleted and their daily stats remain.

End to end:

- Headless Playwright loads a test page with the snippet and is stored as `browser_agent` with pageview, scroll, and click events.
- A test page with human-like input sends one page view and one leave, plus one `ai_referral` when the referrer is an AI answer. The human spec lists the rest of the human tests.
- The Worker, run in Miniflare, passes the origin response through unchanged when Radar is unreachable.

## Out of scope

- Billing, plans, and signup for the hosted version.
- ClickHouse or any second database.
- Real-time live view, CSV or API export, custom alerts.
- Session video replay.
- AI-generated summaries of interests.
- Shopify app, Wix, Squarespace, and Webflow integrations (the snippet works there; server-side data needs Cloudflare).
- WordPress.org directory listing.
- Linking Platinum orders to Radar sites.
