# Platinum Radar

See which AI agents visit your website: which ones, when, what they read, what they scroll and click, and whether they respect your `robots.txt`. Self-hosted, open source (AGPL-3.0).

## Run it on your own server

You need a Linux server with Docker and a hostname pointing at it.

```bash
git clone <this repo> platinum-radar
cd platinum-radar/docker
cp .env.example .env    # fill in RADAR_DOMAIN, APP_URL, AUTH_SECRET, POSTGRES_PASSWORD
docker compose up -d
```

Open `https://<your hostname>`, create the owner account, add a site, and paste the script tag into the site's pages.

Caddy listens on ports 80 and 443 and gets a certificate from Let's Encrypt, which needs both ports reachable from the internet. `HTTP_PORT` and `HTTPS_PORT` in `.env` change the host ports, for example when another proxy on the server forwards to Caddy.

If you put a CDN or load balancer (such as Cloudflare) in front of Caddy, Radar sees the proxy's IP address instead of the visitor's unless Caddy is configured to trust that proxy. That setup is not covered in v1.

Every visitor's browser loads the tracking script (`/a.js`) from Radar. After that, human visitors send nothing, with one exception: a human who arrives from an AI answer (for example a ChatGPT link) sends one anonymous count, with no IP address, visit ID or fingerprint. Only visitors that look automated are recorded, and IP addresses from home networks are shortened before they are stored.

## Develop

```bash
docker compose -f docker/compose.dev.yml up -d
cp .env.example .env.local   # set AUTH_SECRET
npm install
npm run db:migrate
npm run dev
```

Tests: `npm test` (unit), `npm run test:db` (database), `npm run test:e2e` (browser).
