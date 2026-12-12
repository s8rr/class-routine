# routine-tracker

Cloudflare Worker that collects anonymous visit data and posts a summary embed to
a Discord webhook every 30 minutes.

## What it stores

| Field | Example | Notes |
| --- | --- | --- |
| `path` | `/teacher.html` | Page pathname only, no query string |
| `referrer` | `https://facebook.com/...` | `document.referrer` |
| `country` / `region` / `city` | `BD` / `Dhaka` / `Dhaka` | From Cloudflare |
| `device` / `os` / `browser` | `mobile` / `Android` / `Chrome` | Parsed from the user agent |
| `screen` | `390x844` | Viewport-independent screen size |
| `ip_hash` | `9f2c…` | Salted SHA-256 prefix — the raw IP is **never** stored |
| `is_bot` | `0` | Common crawlers/preview bots are flagged and excluded from reports |

No cookies are used. The site sends a single POST per page load.

## 1. Create the database

```bash
cd worker
npx wrangler login
npx wrangler d1 create routine-analytics
```

Copy the returned `database_id` into `wrangler.toml`, then create the table:

```bash
npx wrangler d1 execute routine-analytics --remote --file=schema.sql
```

## 2. Add secrets

```bash
npx wrangler secret put DISCORD_WEBHOOK   # channel > Edit Channel > Integrations > Webhooks
npx wrangler secret put IP_SALT           # any long random string
npx wrangler secret put TEST_KEY          # optional, enables /digest-now?key=...
```

The webhook URL must stay server-side. Never put it in `tracker.js`.

## 3. Deploy

```bash
npx wrangler deploy
```

This prints a URL like `https://routine-tracker.<account>.workers.dev`.

### Optional: nicer endpoint

In the Cloudflare dashboard open **Workers & Pages → routine-tracker → Settings →
Domains & Routes → Add custom domain** and use `track.sabbir.cc`. Cloudflare
proxies that hostname automatically, so you do **not** need to change the
`routine` CNAME or put the main site behind the proxy.

Then point the site tracker at it:

```js
// tracker.js
var ENDPOINT = "https://track.sabbir.cc/track";
```

## 4. Test

```bash
# send a fake visit
curl -X POST "https://track.sabbir.cc/track" \
  -H "Content-Type: text/plain" \
  -d '{"path":"/test","ref":"","screen":"390x844","lang":"en-US","tz":"Asia/Dhaka"}'

# force a digest now (requires TEST_KEY)
curl "https://track.sabbir.cc/digest-now?key=YOUR_TEST_KEY"
```

Watch live logs with:

```bash
npx wrangler tail
```

## Notes

- Free plan limits: 100k Worker requests/day and the included D1 quota are far
  above this site's traffic.
- Cron triggers are also available on the free plan.
- `wrangler.toml` reads `DIGEST_WINDOW_MINUTES`; if you change it, update the
  cron expression too.
- Visits older than `RETENTION_DAYS` are deleted automatically.
- If you ever leak the webhook URL, delete it in Discord and create a new one.
